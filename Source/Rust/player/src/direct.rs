use super::*;
use std::{
    sync::{Arc, mpsc},
    thread,
    time::{Duration, Instant},
};
use windows::Win32::{
    Graphics::{
        Direct3D11::*,
        Dxgi::{Common::*, *},
    },
    System::WinRT::Direct3D11::IDirect3DDxgiInterfaceAccess,
};
use windows::core::Interface;
pub static SKIP_REPEATS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);
pub static AMBIENT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
type Settings = capture::Settings;

// The native player clock (12) can align its own audio and therefore look
// further ahead than desktop capture. Both have child windows, so the
// presence of WS_CHILD alone cannot be used to distinguish these paths.
fn output_plan(s: Settings, source: f64) -> (i32, i32) {
    if let Some(rate) = s.target_rate() {
        return (12, rate);
    }
    let input = source.round().clamp(1., 240.) as i32;
    let rate = (source * s.multiplier as f64).round() as i32;
    if (2..=6).contains(&s.multiplier) && (24..=180).contains(&rate) {
        (12, rate)
    } else {
        (s.multiplier, input)
    }
}

#[repr(C)]
#[derive(Default)]
struct NextFrame {
    flags: u64,
    target_time: i64,
}

/// The adaptive native presenter waits this long from the source timestamp.
/// Subtract the decoding head start when aligning video with the audio clock.
pub const PRESENT_SECONDS: f64 = 0.275;

pub fn timing(s: Settings, source: f64, speed: f64) -> (f64, f64) {
    if s.multiplier <= 1 { return (0., 0.); }
    let speed = speed.clamp(0.1, 8.);
    let adaptive = output_plan(s, source).0 >= 9;
    // libmpv may only release a new drawing one decoded period in advance.
    // At 24 Hz, subtracting a fixed 100 ms puts that drawing 58 ms late
    // on the native clock. Six-frame holds would expire before their next
    // endpoint arrived, displaying the old image twice. Leave headroom for
    // decoder jitter and compensate the corresponding delay on the audio.
    let period = 1. / (source.max(1.) * speed);
    let lead = (period * if adaptive { 0.8 } else { 1. }).min(0.10);
    let delay = if adaptive { (PRESENT_SECONDS - lead) * speed } else { 0. };
    (lead, delay)
}

// Distinguish an idle decoder from a file actually encoded at 4–6 FPS
// or played at half speed. A fixed 240 ms cutoff resets those on every frame.
fn source_idle_limit(source: f64, speed: f64) -> Duration {
    Duration::from_secs_f64((2.5 / (source * speed).max(1.)).clamp(0.24, 1.))
}

// libmpv builds using the nanosecond player clock also return nanoseconds in
// next_frame_info. Accept either ABI only inside a bounded presentation window.
fn pts_offset_us(target: i64, current_us: i64) -> Option<i64> {
    if target <= 0 { return None; }
    [target / 1000, target].into_iter()
        .filter_map(|t| t.checked_sub(current_us))
        .filter(|t| (-350_000..=250_000).contains(t))
        .min_by_key(|t| t.abs())
}

/// Keep the timeline anchored to decoder presentation times, even on holds.
/// A redraw, seek, or a discontinuity never produces a backwards timestamp.
#[derive(Default)]
struct SourceClock {
    last: i64,
}

impl SourceClock {
    fn advance(&mut self, now: i64, target: Option<i64>, period: i64, hz: i64, reset: bool) -> i64 {
        if reset {
            self.last = 0;
        }
        let expected = self.last + period;
        let mapped = target.unwrap_or(now);
        let stamp = if self.last > 0 && (mapped - expected).abs() < (period / 3).min(hz / 120) {
            expected
        } else {
            mapped
        };
        self.last = stamp.max(self.last + 1);
        self.last
    }
}
#[cfg(test)]
mod cadence_tests {
    use super::*;

    fn config(multiplier: i32) -> Settings {
        Settings { multiplier, ..Default::default() }
    }

    #[test]
    fn output_target_tracks_content_without_exceeding_the_native_cap() {
        for (setting, target) in [(9, 60), (10, 90), (11, 120), (13, 180)] {
            assert_eq!(output_plan(config(setting), 23.976), (12, target));
        }
        assert_eq!(output_plan(config(4), 23.976), (12, 96));
        assert_eq!(output_plan(config(2), 60.), (12, 120));
        assert_eq!(output_plan(config(6), 24.), (12, 144));
        assert_eq!(output_plan(config(6), 60.), (6, 60));
        assert_eq!(output_plan(config(1), 24.), (1, 24));
    }

    #[test]
    fn adaptive_audio_delay_accounts_for_decoder_lead_and_playback_speed() {
        for fps in [12., 23.976, 24., 29.97, 60.] {
            for speed in [0.5, 1., 1.5, 2.] {
                let (lead, delay) = timing(config(9), fps, speed);
                assert!((0. ..=0.1).contains(&lead));
                assert!(lead < 1. / (fps * speed));
                assert!((lead + delay/speed - PRESENT_SECONDS).abs() < 1e-8);
            }
        }
        assert_eq!(timing(config(1), 24., 1.), (0.,0.));
        assert_eq!(timing(config(6), 60., 1.).1, 0.);
    }

    #[test]
    fn sparse_input_and_slow_playback_do_not_flush_motion_history() {
        assert!(source_idle_limit(4.,1.) > Duration::from_millis(250));
        assert!(source_idle_limit(6.,0.5) > Duration::from_millis(335));
        assert_eq!(source_idle_limit(24.,1.), Duration::from_millis(240));
    }

    #[test]
    fn next_frame_clock_accepts_either_time_base_and_rejects_stale_frames() {
        assert_eq!(pts_offset_us(1_041_667_000, 1_000_000), Some(41_667));
        assert_eq!(pts_offset_us(1_041_667, 1_000_000), Some(41_667));
        assert_eq!(pts_offset_us(0, 1_000_000), None);
        assert_eq!(pts_offset_us(8_000_000, 1_000_000), None);
    }

    #[test]
    fn normal_jitter_does_not_change_the_grid_but_variable_cadence_does() {
        let mut clock = SourceClock::default();
        let hz = 24_000;
        assert_eq!(clock.advance(5010, Some(5000), 1000, hz, true), 5000);
        assert_eq!(clock.advance(6050, Some(6115), 1000, hz, false), 6000);
        assert_eq!(clock.advance(6980, None, 1000, hz, false), 7000);
        assert_eq!(clock.advance(9040, Some(9000), 1000, hz, false), 9000);
        assert_eq!(clock.advance(9900, Some(7500), 1000, hz, false), 9001);
        assert_eq!(clock.advance(30100, Some(30000), 500, hz, true), 30000);
    }
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
#[repr(C)]
struct Param {
    i: i32,
    p: H,
}
impl Param {
    fn new<T>(i: i32, p: &mut T) -> Self {
        Self {
            i,
            p: (p as *mut T).cast(),
        }
    }
    fn end() -> Self {
        Self {
            i: 0,
            p: std::ptr::null_mut(),
        }
    }
}
struct Render {
    lib: Library,
    client: H,
    ptr: H,
    wake: Box<thread::Thread>,
}
unsafe extern "C" fn notify(data: H) {
    unsafe { (&*data.cast::<thread::Thread>()).unpark() }
}
type Callback = Option<unsafe extern "C" fn(H)>;
impl Render {
    fn new(client: usize, dev: &ID3D11Device) -> R<Self> {
        let mut r = Self {
            lib: unsafe { Library::new(program().join("Player/libmpv-2.dll")) }.map_err(err)?,
            client: client as H,
            ptr: std::ptr::null_mut(),
            wake: Box::new(thread::current()),
        };
        let mut device = dev.as_raw();
        let mut params = [
            Param {
                i: 1,
                p: c"d3d11".as_ptr().cast_mut().cast(),
            },
            Param::new(21, &mut device),
            Param::end(),
        ];
        let code = call!(r,b"mpv_render_context_create",(*mut H,H,*mut Param)->i32,&mut r.ptr,client as H,params.as_mut_ptr());
        if code < 0 {
            return Err(format!("libmpv D3D11 · {code}"));
        }
        call!(r,b"mpv_render_context_set_update_callback",(H,Callback,H)->(),r.ptr,Some(notify),(&mut *r.wake as *mut thread::Thread).cast());
        Ok(r)
    }
    fn frame(&self) -> bool {
        call!(self,b"mpv_render_context_update",(H)->u64,self.ptr) & 1 != 0
    }
    fn target_time(&self, hz: i64) -> Option<i64> {
        // MPV_RENDER_PARAM_NEXT_FRAME_INFO. target_time shares its epoch with
        // mpv_get_time_us, not QueryPerformanceCounter. Redraws have no PTS.
        let mut info = NextFrame::default();
        let rc = call!(self,b"mpv_render_context_get_info",(H,Param)->i32,self.ptr,Param::new(11,&mut info));
        #[cfg(test)]
        if std::env::var_os("RTX_TEST_CLOCK").is_some() {
            let mp_clock=call!(self,b"mpv_get_time_us",(H)->i64,self.client);
            println!("CLOCK {rc} {} {} {} {}",info.flags,info.target_time,mp_clock,win::qpc());
        }
        if rc < 0 || info.flags & 3 != 1 || info.target_time <= 0 {
            return None;
        }
        let offset = pts_offset_us(info.target_time, call!(self,b"mpv_get_time_us",(H)->i64,self.client))?;
        Some(win::qpc() + offset * hz / 1_000_000)
    }
    fn skip(&self, lock: &ID3D11Multithread) -> R<()> {
        let mut skip = 1i32;
        let mut block = 0i32;
        let mut params = [
            Param::new(13, &mut skip),
            Param::new(12, &mut block),
            Param::end(),
        ];
        unsafe {
            lock.Enter();
        }
        let code = call!(self,b"mpv_render_context_render",(H,*mut Param)->i32,self.ptr,params.as_mut_ptr());
        unsafe {
            lock.Leave();
        }
        if code < 0 {
            Err(format!("Пропуск кадра · {code}"))
        } else {
            Ok(())
        }
    }
    fn draw(
        &self,
        dst: &ID3D11Texture2D,
        ctx: &ID3D11DeviceContext,
        lock: &ID3D11Multithread,
    ) -> R<()> {
        let mut raw = dst.as_raw();
        let mut block = 0i32;
        let mut params = [
            Param::new(22, &mut raw),
            Param::new(12, &mut block),
            Param::end(),
        ];
        unsafe {
            lock.Enter();
            ctx.ClearState();
        }
        let code = call!(self,b"mpv_render_context_render",(H,*mut Param)->i32,self.ptr,params.as_mut_ptr());
        unsafe {
            ctx.ClearState();
            lock.Leave();
        }
        if code < 0 {
            Err(format!("Вывод кадра · {code}"))
        } else {
            Ok(())
        }
    }
}
impl Drop for Render {
    fn drop(&mut self) {
        if !self.ptr.is_null() {
            call!(self,b"mpv_render_context_set_update_callback",(H,Callback,H)->(),self.ptr,None,std::ptr::null_mut());
            call!(self,b"mpv_render_context_free",(H)->(),self.ptr);
        }
    }
}
#[derive(Default, Clone)]
pub struct Report {
    pub message: String,
    pub error: String,
    pub frames: u64,
    pub colors: [u32; 4],
    pub duplicates: u64,
    pub width: i32,
    pub height: i32,
    pub fps: f64,
    pub output: Option<f64>,
    pub generated: Option<f64>,
    pub held: Option<f64>,
    pub drops: u64,
    pub hdr: bool,
    pub active: bool,
}
impl Report {
    fn update_output(&mut self, status: &capture::Status) {
        self.output = status.present_fps;
        self.generated = status.generated_fps;
        self.held = status.held_fps;
        self.drops = status.drops;
        self.hdr = status.rtx_hdr_active && status.hdr_output;
    }
}
enum Msg {
    Configure(Option<Settings>, f64, (i32, i32), mpsc::Sender<()>),
    Speed(f64),
    Stop,
    Refresh(bool),
}
pub struct Pipeline {
    tx: mpsc::Sender<Msg>,
    worker: Option<thread::JoinHandle<()>>,
    pub status: Arc<Mutex<Report>>,
}
impl Pipeline {
    pub fn start(client: usize) -> R<Self> {
        let (tx, rx) = mpsc::channel();
        let (ready, wait) = mpsc::channel();
        let status = Arc::new(Mutex::new(Report::default()));
        let out = status.clone();
        let worker = thread::spawn(move || {
            if let Err(e) = run(client, rx, &ready, &out) {
                out.lock().unwrap().error = e.clone();
                let _ = ready.send(Err(e));
            }
        });
        wait.recv().map_err(err)??;
        Ok(Self {
            worker: Some(worker),
            tx,
            status,
        })
    }
    fn send(&self, msg: Msg) {
        let _ = self.tx.send(msg);
        self.worker.as_ref().unwrap().thread().unpark();
    }
    pub fn configure(
        &self,
        s: Option<Settings>,
        fps: f64,
        source: (i32, i32),
    ) -> mpsc::Receiver<()> {
        let (tx, rx) = mpsc::channel();
        self.send(Msg::Configure(s, fps, source, tx));
        rx
    }
    pub fn refresh(&self, paused: bool) {
        self.send(Msg::Refresh(paused))
    }
    pub fn speed(&self, speed: f64) {
        self.send(Msg::Speed(speed));
    }
}
impl Drop for Pipeline {
    fn drop(&mut self) {
        self.send(Msg::Stop);
        let _ = self.worker.take().unwrap().join();
    }
}
fn texture(dev: &ID3D11Device, w: i32, h: i32, format: DXGI_FORMAT) -> R<ID3D11Texture2D> {
    let mut t = None;
    unsafe {
        dev.CreateTexture2D(
            &D3D11_TEXTURE2D_DESC {
                Width: w as u32,
                Height: h as u32,
                MipLevels: 1,
                ArraySize: 1,
                Format: format,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                BindFlags: (D3D11_BIND_SHADER_RESOURCE.0 | D3D11_BIND_RENDER_TARGET.0) as u32,
                ..Default::default()
            },
            None,
            Some(&mut t),
        )
        .map_err(err)?
    }
    t.ok_or("Нет текстуры вывода".into())
}
fn run(
    client: usize,
    rx: mpsc::Receiver<Msg>,
    ready: &mpsc::Sender<R<()>>,
    out: &Mutex<Report>,
) -> R<()> {
    let dir = program();
    let api = engine::EngineApi::load(&dir)?;
    let dxgi: IDirect3DDxgiInterfaceAccess =
        api.capture_device().map_err(err)?.cast().map_err(err)?;
    let dev: ID3D11Device = unsafe { dxgi.GetInterface().map_err(err)? };
    let ctx = unsafe { dev.GetImmediateContext() }.map_err(err)?;
    let multi: ID3D11Multithread = ctx.cast().map_err(err)?;
    unsafe {
        let _ = multi.SetMultithreadProtected(true);
    }
    let render = Render::new(client, &dev)?;
    let handle = surface();
    let hwnd = HWND(handle as _);
    let _ = ready.send(Ok(()));
    let mut settings = None;
    let mut fps = 24.;
    let mut speed = 1.;
    let mut force = true;
    let root = unsafe { GetAncestor(hwnd, GA_ROOT) };
    let mut hidden = false;
    let mut last_size = (0, 0);
    let mut source = (0, 0);
    let mut chain: Option<IDXGISwapChain1> = None;
    let mut renderer = None;
    let mut pass = None;
    let mut images = None;
    let mut telemetry = capture::Metrics::default();
    let mut status = capture::Status::default();
    let empty = [(0i64, 0i64); 1024];
    let log = std::env::temp_dir().join(format!("panevanta-player-{}.log", std::process::id()));
    let mut last = 0;
    let mut discontinuity = true;
    let mut preview_seek = false;
    let mut preview_shown = false;
    let mut last_input = Instant::now();
    let mut source_clock = SourceClock::default();
    let ticks = win::frequency();
    let mut skipping = true;
    let mut stats = Instant::now();
    let mut last_output_read = stats;
    let mut sample = None;
    let mut sampled = Instant::now();
    let mut lights = |src: &ID3D11Texture2D, colors: &mut [u32; 4]| unsafe {
        if !AMBIENT.load(std::sync::atomic::Ordering::Relaxed) || sampled.elapsed().as_millis() < 38
        {
            return;
        }
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        src.GetDesc(&mut desc);
        if let Some(tex) = sample.as_ref() {
            let tex: &ID3D11Texture2D = tex;
            let mut map = D3D11_MAPPED_SUBRESOURCE::default();
            if ctx
                .Map(
                    tex,
                    0,
                    D3D11_MAP_READ,
                    D3D11_MAP_FLAG_DO_NOT_WAIT.0 as u32,
                    Some(&mut map),
                )
                .is_err()
            {
                return;
            }
            let bytes = std::slice::from_raw_parts(map.pData as *const u8, 64);
            for (i, p) in bytes.chunks_exact(16).enumerate() {
                let avg = |c: usize| (0..4).map(|j| p[j * 4 + c] as u32).sum::<u32>() / 4;
                colors[i] = (avg(0) << 16) | (avg(1) << 8) | avg(2)
            }
            ctx.Unmap(tex, 0);
        } else {
            let d = D3D11_TEXTURE2D_DESC {
                Width: 16,
                Height: 1,
                Usage: D3D11_USAGE_STAGING,
                BindFlags: 0,
                MiscFlags: 0,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                ..desc
            };
            if dev.CreateTexture2D(&d, None, Some(&mut sample)).is_err() {
                return;
            }
        }
        sampled = Instant::now();
        for i in 0..16 {
            let x = desc.Width * ((i / 4 % 2) * 6 + 1 + i % 2) / 10;
            let y = desc.Height * ((i / 8) * 6 + 1 + i % 4 / 2) / 10;
            let b = D3D11_BOX {
                left: x,
                right: x + 1,
                top: y,
                bottom: y + 1,
                front: 0,
                back: 1,
            };
            ctx.CopySubresourceRegion(sample.as_ref().unwrap(), 0, i, 0, 0, src, 0, Some(&b));
        }
    };
    let mut frames = 0;
    let mut report = Report::default();
    let mut acknowledged = None;
    let mut dirty = true;

    loop {
        if !force {
            thread::park_timeout(Duration::from_millis(250));
        }
        while let Ok(msg) = rx.try_recv() {
            match msg {
                Msg::Stop => return Ok(()),
                Msg::Speed(value) => {
                    if value != speed {
                        speed = value;
                        discontinuity = true;
                    }
                }
                Msg::Configure(s, rate, dimensions, ready) => {
                    preview_seek = false;
                    preview_shown = false;
                    source = dimensions;
                    acknowledged = Some(ready);
                    settings = s;
                    fps = rate;
                    dirty = true;
                    force = true;
                    out.lock().unwrap().error.clear();
                    report.error.clear()
                }
                Msg::Refresh(paused) => {
                    preview_seek = paused;
                    // Wait for the first fresh decoder frame instead of resubmitting the old image.
                    discontinuity = true;
                }
            }
        }
        let mut rect = windows::Win32::Foundation::RECT::default();
        if unsafe { GetClientRect(hwnd, &mut rect) }.is_err() {
            return Ok(());
        }
        if acknowledged.is_none() && unsafe { IsIconic(root).as_bool() } {
            if render.frame() {
                render.skip(&multi)?
            }
            hidden = true;
            force = false;
            continue;
        }
        if hidden {
            hidden = false;
            discontinuity = true;
            last_size = (0, 0);
            force = true;
            stats = Instant::now();
            frames = 0;
        }
        let size = (rect.right, rect.bottom);
        if size.0 < 16 || size.1 < 16 {
            force = false;
            continue;
        }
        let resized = last_size != size;
        if resized {
            last_size = size;
            force = true;
            // The native presenter owns its swap chain and resizes it in Present.
            // An ordinary resize must not rebuild NVIDIA models or reset motion history.
            if settings.is_none() && chain.is_none() {
                dirty = true
            }
        }
        let fresh = render.frame();
        if !fresh && !force {
            continue;
        }
        force = false;
        let result = (|| -> R<()> {
            if dirty {
                dirty = false;
                renderer = None;
                pass = None;
                images = None;
                chain = None;
                last = 0;
                telemetry = capture::Metrics::default();
                status = capture::Status::default();
                unsafe {
                    ctx.ClearState();
                    ctx.Flush();
                }
                report = Report::default();
                frames = 0;
                if let Some(s) = settings {
                    let display = win::display(win::SourceId {
                        handle,
                        screen: false,
                    });
                    let (sw, sh) = if source.0 > 0 && source.1 > 0 {
                        source
                    } else {
                        size
                    };
                    let height = if s.height > 0 { sh.min(s.height) } else { sh };
                    let ratio = (height as f64 / sh as f64)
                        .min(8192. / sw as f64)
                        .min(8192. / sh as f64);
                    let w = ((sw as f64 * ratio).round() as i32 & !1).max(16);
                    let h = ((sh as f64 * ratio).round() as i32 & !1).max(16);
                    let rgb = texture(&dev, w, h, DXGI_FORMAT_R8G8B8A8_UNORM)?;
                    let linear = texture(&dev, w, h, DXGI_FORMAT_R8G8B8A8_UNORM_SRGB)?;
                    if s.nr {
                        let lim = if s.nr_resolution == 0 {
                            size
                        } else {
                            (s.nr_resolution * 16 / 9, s.nr_resolution)
                        };
                        pass = Some(nr::Pass::new(
                            &dir,
                            &linear,
                            nr::dimensions(w, h, lim),
                            1.,
                            false,
                        )?);
                    }
                    let hdr = s.hdr && display.hdr;
                    let (factor, interval) = output_plan(s, fps);
                    let params = engine::Parameters {
                        width: w,
                        height: h,
                        fps: interval,
                        factor,
                        quality: s.quality,
                        sr: s.sr.into(),
                        scale: s.scale,
                        hdr: hdr.into(),
                        display_hdr: display.hdr.into(),
                        peak: display.hdr_peak(s.peak).unwrap_or(0),
                        white: 1.,
                    };
                    renderer = Some(api.open(&linear, hwnd, &params, false, &log)?);
                    images = Some((rgb, linear));
                    report.active = true;
                    report.width = w;
                    report.height = h;
                    report.hdr = false;
                    report.message = if s.hdr && !hdr {
                        "Для RTX HDR включите HDR в Windows"
                    } else {
                        "Прямая обработка · D3D11"
                    }
                    .into();
                } else {
                    let gpu: IDXGIDevice = dev.cast().map_err(err)?;
                    let factory: IDXGIFactory2 =
                        unsafe { gpu.GetAdapter().map_err(err)?.GetParent() }.map_err(err)?;
                    let desc = DXGI_SWAP_CHAIN_DESC1 {
                        Width: size.0 as u32,
                        Height: size.1 as u32,
                        Format: DXGI_FORMAT_R8G8B8A8_UNORM,
                        SampleDesc: DXGI_SAMPLE_DESC {
                            Count: 1,
                            Quality: 0,
                        },
                        BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
                        BufferCount: 2,
                        SwapEffect: DXGI_SWAP_EFFECT_FLIP_DISCARD,
                        ..Default::default()
                    };
                    chain = Some(
                        unsafe { factory.CreateSwapChainForHwnd(&dev, hwnd, &desc, None, None) }
                            .map_err(err)?,
                    );
                    unsafe { let _=factory.MakeWindowAssociation(root,DXGI_MWA_NO_WINDOW_CHANGES|DXGI_MWA_NO_ALT_ENTER); }
                    report.width = size.0;
                    report.height = size.1;
                }
                // Shader and model loading is not part of playback.
                stats = Instant::now();
                last_output_read = stats;
            }
            if let Some(chain) = &chain {
                if resized && (report.width, report.height) != size {
                    unsafe {
                        ctx.ClearState();
                        chain
                            .ResizeBuffers(
                                0,
                                size.0 as u32,
                                size.1 as u32,
                                DXGI_FORMAT_UNKNOWN,
                                DXGI_SWAP_CHAIN_FLAG(0),
                            )
                            .map_err(err)?;
                    }
                    report.width = size.0;
                    report.height = size.1;
                }
                let back: ID3D11Texture2D = unsafe { chain.GetBuffer(0) }.map_err(err)?;
                render.draw(&back, &ctx, &multi)?;
                lights(&back, &mut report.colors);
                unsafe { chain.Present(0, DXGI_PRESENT(0)).ok() }.map_err(err)?;
            } else if let (Some(engine), Some((rgb, linear)), Some(s)) =
                (&renderer, &images, settings)
            {
                let target = if fresh { render.target_time(ticks) } else { None };
                // mpv can request an untimed redraw of the same paused
                // image. It must not enter the playback queue a second time.
                let redraw_preview = preview_shown && !preview_seek && !resized && fresh && target.is_none();
                if !redraw_preview { preview_shown = false; }
                render.draw(rgb, &ctx, &multi)?;
                lights(rgb, &mut report.colors);
                let now = win::qpc();
                let skip = SKIP_REPEATS.load(std::sync::atomic::Ordering::Relaxed);
                let reset = discontinuity
                    || last == 0
                    || last_input.elapsed() > source_idle_limit(fps,speed)
                    || skip != skipping;
                skipping = skip;
                last_input = Instant::now();
                if reset {
                    if last > 0 {
                        last += 2;
                    }
                    if let Some(p) = &mut pass {
                        p.invalidate_history();
                    }
                    discontinuity = false;
                }
                // Remove decoder wake-up jitter without forcing variable-rate material
                // onto a constant grid. A seek, pause or speed change breaks the lock.
                let period = (ticks as f64 / (fps * speed).clamp(1., 480.)).round() as i64;
                let (factor, _) = output_plan(s, fps);
                let can_skip = skip && (factor >= 9 || factor == 1) && !reset && !resized && fresh;
                let (lead, _) = timing(s, fps, speed);
                let stamp = target.map(|t| t - (lead * ticks as f64).round() as i64);
                let now = source_clock.advance(now, stamp, period, ticks, reset);
                let transition = engine.motion(rgb, can_skip || redraw_preview);
                if redraw_preview && transition == engine::Transition::Hold {
                    discontinuity = true;
                    return Ok(());
                }
                #[cfg(test)]
                if std::env::var_os("PANEVANTA_TRACE_FRAMES").is_some() {
                    println!("INPUT {} {} {} {:?} {}",win::qpc(),target.unwrap_or(0),now,transition,last);
                }
                if transition == engine::Transition::Hold {
                    report.duplicates += 1;
                    engine.submit(None, 0, now)?;
                    return Ok(());
                }
                if transition == engine::Transition::Cut && let Some(p) = &mut pass {
                    p.invalidate_history();
                }
                // Skip redundant copies and all enhancement passes on a held drawing.
                unsafe { ctx.CopyResource(linear, rgb); }
                let processed = match &mut pass {
                    Some(p) => p.process(linear, s.into())?,
                    None => linear.clone(),
                };
                // VFG needs adjacent source IDs. The native clock spaces the generated frames.
                last += 1;
                if fresh && (std::mem::take(&mut preview_seek) || redraw_preview) {
                    engine.preview_frame(&processed, last, now)?;
                    preview_shown = true;
                    discontinuity = true;
                } else {
                    engine.submit(Some(&processed), last, now)?;
                }
            }
            report.frames += 1;
            frames += 1;
            Ok(())
        })();
        if let Err(e) = result {
            if settings.is_none() {
                return Err(e);
            }
            settings = None;
            dirty = true;
            force = true;
            out.lock().unwrap().error = e;
        } else {
            // Count a held input only as a duplicate, but still let it
            // age out old presentation rates and detect renewed motion.
            let sampled = Instant::now();
            if report.active && sampled.duration_since(last_output_read) >= Duration::from_millis(400) {
                telemetry.read(&log, &mut status, report.frames, &empty);
                report.update_output(&status);
                last_output_read = sampled;
            }
            let elapsed = sampled.duration_since(stats);
            if elapsed >= Duration::from_millis(800) {
                report.fps = frames as f64 / elapsed.as_secs_f64();
                frames = 0;
                stats = sampled;
            }
            let mut state = out.lock().unwrap();
            if !state.error.is_empty() && !report.active {
                report.error = state.error.clone()
            }
            *state = report.clone();
            if let Some(done) = acknowledged.take() {
                let _ = done.send(());
            }
        }
    }
}
