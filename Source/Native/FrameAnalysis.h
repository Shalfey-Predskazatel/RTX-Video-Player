#pragma once

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdlib>
#if defined(_M_X64) || defined(__x86_64__)
#include <emmintrin.h>
#endif

namespace pane {
enum class Transition : int { Hold, Motion, Cut };

// The GPU accumulates one histogram entry per 16x16 region for each image.
// The CPU exporter uses the same palette and decision rule on decoded RGBA.
struct Evidence {
    static constexpr unsigned bins = 1024;
    unsigned active{}, energy{}, soft{}, different{}, stationary{}, localized{}, samples{}, strongTiles{};
    std::array<unsigned, bins> before{}, after{};
    // Sum the centres of blocks that changed strongly in opposite directions.
    // A small subject can leave the frame on one side and another can appear
    // on the other with almost no change in the whole-picture histogram.
    struct Region { unsigned count{}, x{}, y{}; };
    Region brighter{}, darker{};

    // Packed 32 x 18 pair of thumbnails. Only consult it for probable edits.
    static constexpr int cols=32, rows=18;
    std::array<unsigned,cols*rows> thumb{};
    static unsigned pack(int r,int g,int b) {
        return (r>>3) | ((g>>2)<<5) | ((b>>3)<<11);
    }
    bool zoom() const {
        // A camera push must explain detail in multiple parts of the frame.
        // Compare both directions, so a pull back works the same way.
        if (samples<cols*rows) return false;
        constexpr int n=cols*rows;
        int original=0;
        auto error=[](unsigned a,unsigned b) {
            return 8*std::abs(int(a&31)-int(b&31))+
                   4*std::abs(int((a>>5)&63)-int((b>>5)&63))+
                   8*std::abs(int((a>>11)&31)-int((b>>11)&31));
        };
        for(auto pair:thumb) original+=error(pair,pair>>16);
        if(original<3*25*n) return false;
        int budget=std::min(3*32*n,original*44/100);
        for(int shift:{0,16}) {
            int lo=255,hi=0,light=0,light2=0;
            for(auto pair:thumb) {
                unsigned c=pair>>(16-shift);
                int y=((c&31)*2+((c>>5)&63)*2+((c>>11)&31)*2);
                lo=std::min(lo,y);hi=std::max(hi,y);light+=y;light2+=y*y;
            }
            if(hi-lo<48 || int64_t(light2)*n-int64_t(light)*light<144LL*n*n) continue;
            for(int z=12;z<=22;++z) {
                int xs[cols],ys[rows];
                for(int x=0;x<cols;++x) xs[x]=(cols*z+(2*x+1-cols)*10)/(2*z);
                for(int y=0;y<rows;++y) ys[y]=(rows*z+(2*y+1-rows)*10)/(2*z);
                for(int v=-2;v<=2;++v) for(int u=-3;u<=3;++u) {
                    if(xs[0]+u<0 || xs[cols-1]+u>=cols || ys[0]+v<0 || ys[rows-1]+v>=rows) continue;
                    int sum=0, matched=0;
                    for(int y=0;y<rows && sum<budget;++y) {
                        for(int x=0;x<cols;++x) {
                            int d=error(thumb[(ys[y]+v)*cols+xs[x]+u]>>shift,thumb[y*cols+x]>>(16-shift));
                            sum+=d; matched+=d<90;
                        }
                    }
                    if(sum<budget && matched>n/2) return true;
                }
            }
        }
        return false;
    }

    bool oppositeEdges() const {
        if (std::min(brighter.count,darker.count) < std::max(3u,samples/300)
            || brighter.count+darker.count > samples/5) return false;
        auto apart = [&](unsigned a, unsigned b) {
            return std::abs(double(a)/brighter.count-double(b)/darker.count) > 168;
        };
        return apart(brighter.x,darker.x) || apart(brighter.y,darker.y);
    }

    static unsigned color(const unsigned char* p) {
        const int y = (77*p[0]+150*p[1]+29*p[2]+128)>>8;
        const int u = std::clamp(((int(p[2])-y)*144+32896)>>13, 0, 7);
        const int v = std::clamp(((int(p[0])-y)*183+32896)>>13, 0, 7);
        return (y>>4)*64+u*8+v;
    }

    bool cut() const {
        if (!samples) return false;
        // A scrolling camera also moves bright details at opposite sides.
        // Keep interpolating if the rest of the picture moves with them.
        const bool reset = oppositeEdges();
        if (reset && soft <= samples/3 && active <= samples/3) return true;
        if (energy < 17ull*samples) return false;
        uint64_t overlap = 0;
        for (unsigned i=0; i<bins; ++i) overlap += std::min(before[i], after[i]);
        // A whip pan or a rapid pose change can have a very high pixel error
        // while keeping the palette and the background. Protect hard edits
        // and flashes without treating that displacement alone as a cut.
        const double change = 1. - double(overlap)/samples;
        const double mad = double(energy)/samples;
        const double stable = double(stationary)/samples;
        return (reset && change >= .60)
            || (mad >= 17 && change >= .80 && stable < .16)
            || (mad >= 28 && change >= .60)
            || (mad >= 36 && change >= .45 && stable < .17)
            || (mad >= 64 && change >= .42 && stable < .30)
            || (mad >= 105 && stable < .12);
    }

    bool compressionNoise() const {
        // Do not turn low-amplitude block noise on a held drawing into
        // motion. A displaced edge or a coherent pan overrides this test.
        return samples && !localized && stationary==samples &&
               energy*10ull<=samples*16ull && active*6ull<samples &&
               soft*4ull<samples && strongTiles==0;
    }
    bool moving(bool strong=false) const {
        if (strong && compressionNoise()) return false;
        return localized || active > std::max(1u,samples/90) || soft > std::max(2u,samples/24);
    }
};
static_assert(sizeof(Evidence)==(14+2*Evidence::bins+Evidence::cols*Evidence::rows)*sizeof(uint32_t));

// Sampling is done on the decoder thread. No GPU readback or full-size
// intermediate image is needed. Refine possible holds at pixel resolution
// so a moving line inside one tile isn't lost to a global average.
inline Transition classifyRGBA(const unsigned char* previous, const unsigned char* current,
                               unsigned w, unsigned h, bool skip, Evidence* detail = nullptr, int* burst = nullptr) {
    const bool strong = burst && *burst && skip;
    if (burst) *burst=0;
    if (!previous || !current || w<16 || h<16) return Transition::Motion;
    Evidence e;
    const size_t stride = size_t(w)*4;
    for (unsigned y=0;y<h;y+=16) {
        const unsigned cy=std::min(y+8,h-1);
        for (unsigned x=0;x<w;x+=16) {
            const size_t at=cy*stride+size_t(std::min(x+8,w-1))*4;
            const auto* a=previous+at;
            const auto* b=current+at;
            ++e.before[Evidence::color(a)];
            ++e.after[Evidence::color(b)];
            ++e.samples;
            unsigned sum=0, n=0, hard=0, mild=0;
            int direction=0;
            for (unsigned j=y+1;j<y+16 && j<h;j+=4) {
                for (unsigned i=x+1;i<x+16 && i<w;i+=4) {
                    const size_t off=j*stride+i*4;
                    const int r=int(previous[off])-current[off];
                    const int g=int(previous[off+1])-current[off+1];
                    const int b=int(previous[off+2])-current[off+2];
                    unsigned d=(28*std::abs(r)+52*std::abs(g)+20*std::abs(b)+50)/100;
                    sum+=d; ++n;
                    const int signedChange=25*r+60*g+15*b;
                    direction-=signedChange;
                    int l=std::abs(signedChange);
                    hard+=l>350; mild+=l>180;
                }
            }
            unsigned mean=n ? (sum+n/2)/n : 0;
            if (std::abs(direction)>int(n)*4800) {
                auto& region = direction>0 ? e.brighter : e.darker;
                ++region.count;
                region.x+=std::min(x+8,w-1)*256/w;
                region.y+=cy*256/h;
            }
            e.strongTiles+=mean>=10;
            e.energy+=mean;
            e.stationary+=mean<14;
            e.active+=hard>=4;
            e.soft+=mild>=5;
        }
    }
    if (detail) *detail=e;
    if (burst && skip && e.samples && e.energy>20ull*e.samples) *burst=1;
    if (e.cut()) {
        if(w<512 || h<288) return Transition::Cut;
        for(unsigned y=0;y<18;++y) for(unsigned x=0;x<32;++x) {
            auto sample=[&](const unsigned char* image) {
                int r=0,g=0,b=0;
                for(unsigned j:{1u,3u}) for(unsigned i:{1u,3u}) {
                    auto p=image+((4*y+j)*h/72)*stride+((4*x+i)*w/128)*4;
                    r+=p[0];g+=p[1];b+=p[2];
                }
                return Evidence::pack(r/4,g/4,b/4);
            };
            e.thumb[y*32+x]=sample(previous)|(sample(current)<<16);
        }
        if(!e.zoom()) return Transition::Cut;
    }
    if (!skip || e.moving(strong)) return Transition::Motion;
    // Sparse sampling can hit a single ringing edge many times. A local
    // displacement must be confirmed at full resolution, as in MotionRGB.
    for (unsigned y=0;y<h;y+=16) {
        for (unsigned x=0;x<w;x+=16) {
#if defined(_M_X64) || defined(__x86_64__)
            // Skip the exact mass loop only when the weighted RGB difference
            // cannot exceed 12 at any pixel. Ignore alpha, as the scalar path
            // does. Use unaligned loads and never read across a row boundary.
            if (x+16<=w && y+16<=h) {
                __m128i maximum=_mm_setzero_si128();
                for(unsigned j=0;j<16;++j) {
                    const size_t off=size_t(y+j)*stride+size_t(x)*4;
                    for(unsigned k=0;k<64;k+=16) {
                        auto a=_mm_loadu_si128(reinterpret_cast<const __m128i*>(previous+off+k));
                        auto b=_mm_loadu_si128(reinterpret_cast<const __m128i*>(current+off+k));
                        maximum=_mm_max_epu8(maximum,_mm_or_si128(_mm_subs_epu8(a,b),_mm_subs_epu8(b,a)));
                    }
                }
                const auto excess=_mm_subs_epu8(maximum,_mm_set1_epi32(int(0xff0c0c0cu)));
                if (_mm_movemask_epi8(_mm_cmpeq_epi8(excess,_mm_setzero_si128()))==0xffff) continue;
            }
#endif
            unsigned mass=0, edges=0;
            for (unsigned j=y;j<y+16 && j<h;++j) {
                for (unsigned i=x;i<x+16 && i<w;++i) {
                    const size_t off=j*stride+i*4;
                    const int r=std::abs(int(previous[off])-current[off]);
                    const int g=std::abs(int(previous[off+1])-current[off+1]);
                    const int b=std::abs(int(previous[off+2])-current[off+2]);
                    int d=28*r+52*g+20*b;
                    mass+=std::clamp(d-1200,0,8000);
                    edges+=d>7200;
                }
            }
            // A vertical contour can slide by one pixel between sample
            // columns. Six strong changes in one tile survive compression
            // noise without requiring the contour to fill the whole block.
            if (mass>=150000 || edges>=6) {
                if (detail) detail->localized=1;
                return Transition::Motion;
            }
        }
    }
    return Transition::Hold;
}
} // namespace pane
