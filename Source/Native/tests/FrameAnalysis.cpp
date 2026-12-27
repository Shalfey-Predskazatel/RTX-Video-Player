// File path: exercise hold/motion/cut decisions without a GPU. If a DLL path
// is supplied, check both player UNORM and capture scRGB compute shaders on
// the actual D3D11 device too. No UI, external video or model files needed.
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <wrl/client.h>
#include "../FrameAnalysis.h"
#include <filesystem>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

using Microsoft::WRL::ComPtr;
using pane::Transition;
namespace fs = std::filesystem;
constexpr unsigned w=318,h=174; // workgroups at both edges are partial
using Image = std::vector<uint32_t>;
static Image square(int x) {
    Image im(w*h,0xff303030);
    for (int j=38;j<115;++j)
        for (int i=x;i<x+60;++i) im[j*w+i]=0xffffd4bb;
    return im;
}
static void check(bool result, const char* message) {
    if (!result) throw std::runtime_error(message);
}
static Transition classify(const Image& a, const Image& b, bool skip=true) {
    return pane::classifyRGBA(reinterpret_cast<const uint8_t*>(a.data()),
                              reinterpret_cast<const uint8_t*>(b.data()), w,h,skip);
}
static void fileTests() {
    // A close-up of a detailed central patch survives even a large
    // histogram change. A flash and an unrelated pattern must not.
    pane::Evidence pair{};
    pair.samples=120*68;
    pair.energy=pair.samples*78;
    pair.before[0]=pair.after[900]=pair.samples;
    auto col=[](int x,int y){
        int l=((x*47+y*73)%7)*39;
        return pane::Evidence::pack(l,l,l/2);
    };
    for(int y=0;y<18;y++) for(int x=0;x<32;x++)
        pair.thumb[y*32+x]=col(x,y)|(col(8+x/2,(9+y)/2)<<16);
    check(pair.cut() && pair.zoom(),"zoom versus cut");
    for(auto& c:pair.thumb) c=(c<<16)|(c>>16);
    check(pair.zoom(),"reverse zoom");
    for(auto& c:pair.thumb) c|=0xffff0000u;
    check(!pair.zoom(),"flash must stay a cut");
    for(unsigned i=0;i<pair.thumb.size();++i)
        pair.thumb[i]=col(i%32,i/32)|(col((i*71)%23,(i*211)%17)<<16);
    check(!pair.zoom(),"unrelated pattern");
    const auto a=square(24);
    int burst=1;
    auto timed=[&](const Image& b,bool skip=true) {
        return pane::classifyRGBA(reinterpret_cast<const uint8_t*>(a.data()),
            reinterpret_cast<const uint8_t*>(b.data()),w,h,skip,nullptr,&burst);
    };
    auto ringingAfterPan=a;
    for(int y=16;y<48;y++) for(int x=112;x<144;x++) ringingAfterPan[y*w+x]+=0x050505;
    check(timed(ringingAfterPan)==Transition::Hold,"post-pan compression noise");
    check(timed(ringingAfterPan)==Transition::Motion,"do not chain suppression");
    burst=1;
    check(timed(square(25))==Transition::Motion,"one-pixel motion after pan");
    burst=1;
    check(timed(ringingAfterPan,false)==Transition::Motion && !burst,"skip override resets history");
    auto noise=a;
    for(unsigned i=0;i<noise.size();++i)
        if ((i*11)%23<7) noise[i]^=0x010101;
    // Exercise both the vector prefilter and the scalar edge tiles.
    // None of these thin contours touches the sparse sampling grid.
    for(unsigned x : {15u,w-2}) {
        auto stripe=a;
        for(auto& px:stripe) px^=0xff000000u;
        check(classify(a,stripe)==Transition::Hold,"ignore alpha-only changes");
        for(unsigned j=0;j<5;++j) stripe[(h-6+j)*w+x]=0xffdddddd;
        check(classify(a,stripe)==Transition::Hold,"five isolated bright pixels");
        stripe[(h-1)*w+x]=0xffdddddd;
        check(classify(a,stripe)==Transition::Motion,"edge of partial final row");
        stripe=a;
        for(unsigned j=0;j<6;++j) stripe[(10+j)*w+x]=0xffdddddd;
        check(classify(a,stripe)==Transition::Motion,"six-pixel contour at tile edge");
        for(unsigned j=0;j<6;++j) stripe[(10+j)*w+x]=0xff3c3c3c;
        check(classify(a,stripe)==Transition::Hold,"zero mass at threshold");
    }
    check(classify(a,a)==Transition::Hold,"exact duplicate");
    check(classify(a,a,false)==Transition::Motion,"explicitly disabled skip");
    check(classify(a,noise)==Transition::Hold,"codec noise");
    auto block=a;
    for (int j=0;j<4;++j)
        for (int i=0;i<4;++i) block[(24+j)*w+32+i]=0xff626262;
    check(classify(a,block)==Transition::Hold,"isolated compression block");
    check(classify(a,square(25))==Transition::Motion,"one-pixel motion");
    check(classify(a,square(207))==Transition::Motion,"position jump in same shot");
    check(classify(square(1),square(255))==Transition::Cut,"subject reset at opposite edges");
    auto ringing=a;
    // Four sparse codec outliers hit the same subsampling phase, but
    // together are inconsequential on the full-resolution grid.
    for (int j=0;j<4;++j) ringing[(17+4*j)*w+17]=0xff5d5d5d;
    check(classify(a,ringing)==Transition::Hold,"sparse codec ringing");
    check(classify(a,Image(w*h,0xffffffff))==Transition::Cut,"cut to white");
    check(classify(a,Image(w*h,0xffffffff),false)==Transition::Cut,"cut without skip");
    auto edge=a;
    for(int y=100;y<129;y++) edge[y*w+w-1]=0xffffffff;
    check(classify(a,edge)==Transition::Motion,"thin line at last column");
    auto pan=a;
    for(unsigned i=0;i<pan.size();++i) if((i%8)<6) pan[i]-=0x030303;
    check(classify(a,pan)==Transition::Motion,"coherent low-contrast motion");
    std::cout << "CPU holds, detail, displacement, cut and skip override OK\n";
}
struct Settings {
    int width, height, fps, factor, quality, sr, hdr, displayHdr, peak;
    float white, scale;
};
using Device = HRESULT (*)(ID3D11Device**);
using Create = void* (*)(ID3D11Texture2D*,HWND,const Settings*,int,const wchar_t*,const wchar_t*,char*,size_t);
using Motion = int (*)(void*,ID3D11Texture2D*,int);
using Destroy = void (*)(void*);
static void gpuTests(HMODULE dll, bool hdr) {
    auto deviceFn=reinterpret_cast<Device>(GetProcAddress(dll,"PaneCreateCaptureDevice"));
    auto open=reinterpret_cast<Create>(GetProcAddress(dll,"PaneCreateCalibrated"));
    auto changed=reinterpret_cast<Motion>(GetProcAddress(dll,"PaneMotionState"));
    auto close=reinterpret_cast<Destroy>(GetProcAddress(dll,"PaneDestroy"));
    check(deviceFn && open && changed && close, "DLL interface");
    ComPtr<ID3D11Device> device;
    check(SUCCEEDED(deviceFn(&device)), "D3D11 device");
    ComPtr<ID3D11DeviceContext> ctx;
    device->GetImmediateContext(&ctx);
    D3D11_TEXTURE2D_DESC desc{};
    desc.Width=w;desc.Height=h;
    desc.ArraySize=desc.MipLevels=desc.SampleDesc.Count=1;
    desc.Format=hdr ? DXGI_FORMAT_R16G16B16A16_FLOAT : DXGI_FORMAT_R8G8B8A8_UNORM;
    desc.BindFlags=D3D11_BIND_SHADER_RESOURCE;
    ComPtr<ID3D11Texture2D> texture;
    check(SUCCEEDED(device->CreateTexture2D(&desc,nullptr,&texture)),"D3D11 texture");
    Settings settings{w,h,24,1,1,0,0,0,0,1.f,1.f};
    char error[512]{};
    const auto path=fs::temp_directory_path() / (L"vfg-motion-"+std::to_wstring(GetCurrentProcessId())+L".log");
    std::unique_ptr<void,Destroy> engine(open(texture.Get(),nullptr,&settings,hdr,L"",path.c_str(),error,sizeof(error)),close);
    check(bool(engine),error);
    auto probe=[&](const auto& data,bool skip=true) {
        ctx->UpdateSubresource(texture.Get(),0,nullptr,data.data(),UINT(w*sizeof(data[0])),0);
        // Keep driver scheduling out of the deterministic classification check.
        ctx->Flush();
        return Transition(changed(engine.get(),texture.Get(),skip));
    };
    if (hdr) {
        std::vector<uint64_t> bright(w*h,0x3c00400040004000ull); // scRGB 2.0
        check(probe(bright)==Transition::Motion,"HDR seed");
        check(probe(bright)==Transition::Hold,"HDR still");
        for (int y=13;y<93;y++)
            for(int x=59;x<105;x++) bright[y*w+x]=0x3c00440044004400ull; // 4.0
        check(probe(bright)==Transition::Motion,"HDR detail above white");
        check(probe(bright)==Transition::Hold,"HDR anchor updated");
    } else {
        const auto a=square(24);
        check(probe(a)==Transition::Motion,"first frame");
        check(probe(a)==Transition::Hold,"GPU hold");
        check(probe(Image(w*h,0xffffffff))==Transition::Cut,"flash");
        check(probe(a)==Transition::Cut,"return from flash");
        auto noise=a;
        for(int y=16;y<48;y++) for(int x=112;x<144;x++) noise[y*w+x]+=0x050505;
        check(probe(noise)==Transition::Hold,"post-flash noise");
        check(probe(noise)==Transition::Motion,"guard expires after one frame");
        check(probe(a,false)==Transition::Motion,"restore anchor");
        auto block=a;
        for (int j=0;j<4;++j)
            for (int i=0;i<4;++i) block[(24+j)*w+32+i]=0xff626262;
        check(probe(block)==Transition::Hold,"GPU isolated compression block");
        check(probe(a,false)==Transition::Motion,"GPU skip off");
        check(probe(square(25))==Transition::Motion,"GPU one-pixel motion");
        check(probe(square(207))==Transition::Motion,"GPU position jump");
        check(probe(square(255))==Transition::Motion,"GPU slide to edge");
        check(probe(square(1))==Transition::Cut,"GPU subject reset at opposite edges");
        check(probe(Image(w*h,0xffffffff))==Transition::Cut,"GPU hard cut");
    }
    engine.reset();
    fs::remove(path);
    std::cout << (hdr?"scRGB":"UNORM") << " D3D11 motion OK\n";
}
int wmain(int argc, wchar_t** argv) try {
    fileTests();
    if(argc==1) return 0;
    std::unique_ptr<HINSTANCE__,decltype(&FreeLibrary)> dll(LoadLibraryExW(
        fs::absolute(argv[1]).c_str(),nullptr,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_DEFAULT_DIRS),FreeLibrary);
    check(bool(dll),"load native DLL");
    gpuTests(dll.get(),false);
    gpuTests(dll.get(),true);
    return 0;
} catch(const std::exception& e) {
    std::cerr << "FAIL " << e.what() << '\n';
    return 1;
}
