//! Opt-in GPU integration test. Run the test binary from an isolated portable
//! app directory, next to the native module, Player/ and Dependencies/.
use super::*;
use std::sync::atomic::Ordering;
use std::thread;
use std::time::{Duration, Instant};

fn param<T: std::str::FromStr>(key: &str, fallback: T) -> T {
    std::env::var(key)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(fallback)
}


// A renderer can still be active while a disk or GPU stall has stopped
// playback. Validate elapsed media time as well as native presentation counts.
fn timing_ok(wall: f64, media: f64, speed: f64, worst_poll_gap: f64) -> bool {
    wall > 0. && media > 0. && speed > 0.
        && (media / speed - wall).abs() <= 0.75
        && worst_poll_gap <= 0.75
}

#[test]
fn rejects_stalled_playback_even_with_a_healthy_last_fps_sample() {
    assert!(timing_ok(59.93, 59.916, 1., 0.092));
    assert!(timing_ok(30., 60., 2., 0.105));
    assert!(!timing_ok(64.29, 22.75, 1., 0.08));
    assert!(!timing_ok(60., 59.9, 1., 1.6));
    assert!(!timing_ok(60., f64::NAN, 1., 0.1));
}

#[test]
#[ignore = "requires libmpv, D3D11, an NVIDIA runtime and a local test clip"]
fn live_cadence() {
    let path = std::env::var("RTX_TEST_CLIP").expect("RTX_TEST_CLIP");
    assert!(std::path::Path::new(&path).is_file());
    let skip = param("RTX_TEST_SKIP", 1) != 0;
    direct::SKIP_REPEATS.store(skip, Ordering::Relaxed);
    let (ready, wait) = std::sync::mpsc::channel();
    let (quit, done) = std::sync::mpsc::channel::<()>();
    // Keep the swapchain on its own message-pumping window thread. The top
    // level stays hidden throughout, so the test never steals keyboard focus.
    let window = thread::spawn(move || unsafe {
        let root = CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            w!("STATIC"),
            w!("Playback test"),
            WS_POPUP | WS_CLIPCHILDREN,
            0,
            0,
            1280,
            720,
            None,
            None,
            None,
            None,
        )
        .unwrap();
        let child = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            w!("STATIC"),
            w!("Surface"),
            WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS,
            0,
            0,
            1280,
            720,
            Some(root),
            None,
            None,
            None,
        )
        .unwrap();
        ready.send(child.0 as usize).unwrap();
        let mut msg = MSG::default();
        while matches!(done.try_recv(), Err(std::sync::mpsc::TryRecvError::Empty)) {
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            thread::sleep(Duration::from_millis(2));
        }
        let _ = DestroyWindow(root);
    });
    let child = wait.recv_timeout(Duration::from_secs(5)).unwrap();
    SURFACE.store(child, Ordering::Release);
    let mut mp = Core::new(child, true).unwrap();
    mp.cmd(&["set", "mute", "yes"]).unwrap();
    mp.cmd(&["set", "pause", "yes"]).unwrap();
    let start = param("RTX_TEST_START", 0.);
    mp.cmd(&[
        "loadfile",
        &path,
        "replace",
        "-1",
        &format!("start={start:.3}"),
    ])
    .unwrap();
    let init = Instant::now();
    loop {
        mp.poll();
        assert!(mp.error.is_empty(), "{}", mp.error);
        if !mp.get("dwidth").is_empty() && !mp.get("container-fps").is_empty() {
            break;
        }
        assert!(init.elapsed().as_secs() < 12, "no video");
        thread::sleep(Duration::from_millis(20));
    }
    let source = (
        mp.get("dwidth").parse().unwrap(),
        mp.get("dheight").parse().unwrap(),
    );
    let fps = mp.get("container-fps").parse::<f64>().unwrap();
    let settings = capture::Settings {
        multiplier: param("RTX_TEST_MODE", 9),
        quality: param("RTX_TEST_QUALITY", 1),
        height: param("RTX_TEST_HEIGHT", 1080),
        hdr: false,
        nr: false,
        sr: param("RTX_TEST_SR", 0) != 0,
        scale: 1.5,
        ..Default::default()
    }
    .validated()
    .unwrap();
    let speed = param("RTX_TEST_SPEED", 1.);
    mp.cmd(&["set", "speed", &speed.to_string()]).unwrap();
    mp.sync_timing(Some((settings, fps)));
    let lead = mp.get("video-timing-offset");
    let delay = mp.get("audio-delay");
    println!("compensation={delay} speed={speed}");
    let rx = mp
        .pipeline
        .as_ref()
        .unwrap()
        .configure(Some(settings), fps, source);
    rx.recv_timeout(Duration::from_secs(18))
        .expect("renderer startup");
    let seconds = param("RTX_TEST_SECONDS", 12.);
    let seek = param("RTX_TEST_SEEK", 0.);
    let pause_for: f64 = param("RTX_TEST_PAUSE", 0.);
    let assert_still = param("RTX_TEST_STILL", 0) != 0;
    let scrub = param("RTX_TEST_SCRUB", 0) != 0;
    let mut saw_idle = false;
    let mut saw_recovery = false;
    let mut paused = false;
    let mut scrubbed = false;
    let mut sought = false;
    mp.cmd(&["set", "pause", "no"]).unwrap();
    let started = Instant::now();
    let mut count = 0;
    println!(
        "QPC {} {} {fps} {source:?} lead={lead}",
        win::qpc(),
        win::frequency()
    );
    let mut tag = String::new();
    let mut last_poll = 0.;
    let mut worst_poll_gap = 0.0_f64;
    let strict = param("RTX_TEST_STRICT", 0) != 0;
    let timing;
    loop {
        thread::sleep(Duration::from_millis(50));
        mp.poll();
        let st = mp.pipeline.as_ref().unwrap().status.lock().unwrap().clone();
        assert!(st.error.is_empty(), "direct renderer {}", st.error);
        assert!(mp.error.is_empty(), "mpv {}", mp.error);
        let elapsed = started.elapsed().as_secs_f64();
        worst_poll_gap = worst_poll_gap.max(elapsed - last_poll);
        last_poll = elapsed;
        if assert_still {
            // The test clip holds one drawing between 12.0 and 14.25 s.
            if (13.5..14.25).contains(&elapsed) && st.fps == 0.
                && st.output == Some(0.) && st.generated == Some(0.)
            {
                saw_idle = true;
            }
            if saw_idle && (15.25..16.5).contains(&elapsed)
                && st.generated.is_some_and(|fps| fps > 20.)
            {
                saw_recovery = true;
            }
        }
        if count % 10 == 0 || std::env::var_os("RTX_TEST_CLOCK").is_some() {
            let time = mp.get("time-pos");
            let drops = mp.get("decoder-frame-drop-count");
            let av = mp.get("avsync");
            let audio = mp.get("audio-pts");
            let video = mp.get("video-pts");
            println!("SYNC {} {audio} {video} {av}", win::qpc());
            println!(
                "S {elapsed:.3} {} {time} {} {} {:.2} {:.2} {drops} {av}",
                win::qpc(),
                st.frames,
                st.duplicates,
                st.fps,
                st.output.unwrap_or_default()
            );
        }
        count += 1;
        if scrub && elapsed > 1.6 && !scrubbed {
            mp.cmd(&["set", "pause", "yes"]).unwrap();
            thread::sleep(Duration::from_millis(450));
            for (seconds, wait) in [(7.0,500),(1.0,500),(17.0,500),(5.0,85),(2.0,85),(21.0,500)] {
                println!("SCRUB {} {seconds} {wait}", win::qpc());
                mp.cmd(&["seek", &seconds.to_string(), "absolute+exact"]).unwrap();
                mp.pipeline.as_ref().unwrap().refresh(true);
                thread::sleep(Duration::from_millis(wait));
                mp.poll();
            }
            println!("RESUME {}", win::qpc());
            mp.cmd(&["set", "pause", "no"]).unwrap();
            scrubbed = true;
        }
        if pause_for > 0. && elapsed > 1.3 && !paused {
            mp.cmd(&["set", "pause", "yes"]).unwrap();
            thread::sleep(Duration::from_secs_f64(pause_for.min(5.)));
            mp.cmd(&["set", "pause", "no"]).unwrap();
            paused = true;
        }
        if seek > 0. && elapsed > 2.7 && !sought {
            mp.cmd(&["seek", &seek.to_string(), "absolute+exact"])
                .unwrap();
            mp.pipeline.as_ref().unwrap().refresh(false);
            sought = true;
        }
        if elapsed >= seconds || mp.get("eof-reached") == "yes" {
            tag.push_str(&format!(
                "{elapsed:.3} {} {} {}",
                mp.get("time-pos"),
                st.frames,
                st.duplicates
            ));
            let media = mp.get("time-pos").parse::<f64>().unwrap_or(f64::NAN) - start;
            timing = timing_ok(elapsed, media, speed, worst_poll_gap);
            assert!(st.active && st.frames > 1, "not processing");
            break;
        }
    }
    drop(mp);
    let _ = quit.send(());
    window.join().unwrap();
    SURFACE.store(0, Ordering::Release);
    let log = std::env::temp_dir().join(format!("panevanta-player-{}.log", std::process::id()));
    std::fs::copy(&log, "live.log").unwrap();
    let _ = std::fs::remove_file(log);
    println!("RESULT {tag}");
    println!("TIMING worst_poll_gap={worst_poll_gap:.3} ok={timing}");
    if strict {
        assert!(!scrub && seek == 0. && pause_for == 0., "strict timing needs uninterrupted playback");
        assert!(timing, "playback stalled or diverged from media time: {tag}");
    }
    if assert_still {
        assert!(saw_idle, "statistics did not settle on a still drawing");
        assert!(saw_recovery, "generation counter failed to resume");
    }
}
