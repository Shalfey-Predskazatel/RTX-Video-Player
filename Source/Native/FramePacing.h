#pragma once

#include <algorithm>
#include <cstdint>

namespace pane {

// Keep one source image until its successor arrives. A quiet source must also
// get a final presentation without another call from the capture thread.
struct HeldImage {
    int64_t sequence{}, captured{}, due{};
    int slot{};
    bool preview{};

    bool canInterpolate(int64_t nextSequence, int64_t nextCapture) const {
        return sequence > 0 && nextSequence > sequence && nextSequence - sequence == 1
            && nextCapture > captured;
    }

    // A draining display alone is not evidence that the video is still
    // feeding us identical drawings. Avoid replaying an already presented
    // original when an idle source wakes up, or after a stalled capture.
    bool canResume(int64_t nextSequence, int64_t nextCapture, int64_t lastMatch, int64_t horizon) const {
        return canInterpolate(nextSequence, nextCapture) && lastMatch > captured
            && lastMatch < nextCapture && nextCapture - lastMatch <= horizon;
    }
};

inline int64_t idleDelay(int64_t frequency, int fps) {
    return (frequency * 2 + fps - 1) / fps;
}

// Quantize absolute source times rather than rounding each gap separately.
// At 24 -> 60 this apportions five slots across every pair of source frames.
struct AnimationInterval {
    int64_t start;
    int count;
};

// For fractional conversion, use the actual location of the display tick
// between source drawings. Rounding each endpoint to the nearest display
// tick produces uneven velocity even when every Present is exactly on time.
struct SamplePhase {
    float first{}, step{};
    float at(int i) const { return first + i*step; }
};

inline SamplePhase samplePhase(int64_t from, int64_t to,
                               int64_t frequency, int rate, int count) {
    if (count < 2 || count > 5 || to <= from) return {};
    const double duration = double(to-from)*rate/frequency;
    // At 23.976 Hz the clock drifts slowly through the output grid.
    // Keep the 2:3 pattern centered instead of asking the model for
    // near-zero or near-one timesteps that can reverse fine motion.
    if (duration >= 2.46 && duration <= 2.54 && (count == 2 || count == 3))
        return {count == 2 ? .2f : 0.f, .4f};
    return {};
}

// Extreme time samples of a large displacement can jump visibly at either
// endpoint. Split only on output slots. On very long intervals first
// generate one central slot from the source drawings. This keeps local
// boundaries away from unstable extreme time samples such as 5/45.
// All boundaries are presented. N slots still take N-1 inferences.
struct MotionSpan {
    int from, to, part, center;
    static constexpr int centerSlot = 2;
    int left() const { return center && from == center ? centerSlot : (part+1)&1; }
    int right() const { return center && to == center ? centerSlot : part&1; }
    int base() const { return to > center ? center : 0; }
    int end(int count) const { return to < center ? center : count; }
    float boundaryTime(int count) const { return float(to-base())/float(end(count)-base()); }
    float time(int i) const { return float(i-from)/float(to-from); }
};

inline MotionSpan motionSpan(int i, int count, bool subdivide=true) {
    const int parts = subdivide ? (count+4)/5 : 1;
    const int center = parts > 4 ? (parts/2)*count/parts : 0;
    int from=0;
    for (int part=0; part<parts; ++part) {
        const int to=(part+1)*count/parts;
        if (i<to) return {from,to,part,center};
        from=to;
    }
    return {0,count,0,0};
}

// For sustained overload shorten a late interval on its original end grid.
// Always keep the source drawing. Re-sample the remaining duration at equal
// fractions rather than jumping to the last frame of an overdue batch.
inline int overdueSlots(int64_t now, int64_t due, int64_t frequency, int rate, int count) {
    if (count < 2 || now <= due) return 0;
    const auto lateTicks = (now-due)*rate;
    const auto margin = std::max<int64_t>(2*frequency, frequency*rate/30);
    if (lateTicks <= margin) return 0;
    return int(std::min<int64_t>(count-1, (lateTicks-margin+frequency-1)/frequency));
}

inline AnimationInterval animationInterval(int64_t first, int64_t from, int64_t to,
                                          int64_t frequency, int rate, int capacity,
                                          int minCadence = 5, bool exact = false) {
    auto tick = [&](int64_t time) {
        const auto bias = exact ? frequency * 39 / 40 : frequency / 2;
        return ((time - first) * rate + bias) / frequency;
    };
    const auto end = tick(to);
    // At 6 drawings/sec a single missed 60 Hz desktop refresh changes an
    // interval from 167 to 183 ms. Leave room for it without increasing
    // the presentation delay or treating an entire pause as continuous.
    // The player can look ahead further than live desktop capture because
    // it has access to the source timeline and can align its own audio.
    const int limit = std::min(capacity, (rate + minCadence - 1) / minCadence);
    const int count = int(std::clamp<int64_t>(end - tick(from), 0, limit));
    return {first + ((end - count) * frequency + rate / 2) / rate, count};
}

// QPC ticks per frame need not be integral. Carry the remainder so a long
// session does not gradually outrun the source or the display.
class FramePacing {
    const int64_t rate;
    const int64_t whole, fraction;
    int64_t remainder{};
    int64_t next{}, debt{}, lastPresent{};
    bool smooth;

    void reset(int64_t time) {
        next = time;
        remainder = 0;
        debt = 0;
    }
public:
    FramePacing(int64_t frequency, int fps, int factor, bool smoothRecovery = false)
        : rate(int64_t(fps) * factor), whole(std::max<int64_t>(1, frequency / rate)),
          fraction(frequency % rate), smooth(smoothRecovery) {}

    int64_t deadline() const { return next; }
    // The logical deadline may include time reserved for DXGI. When a GPU
    // stall consumes that reserve do not flip the next sample immediately.
    // Pay the accumulated delay back over multiple presentation intervals.
    int64_t submitAfter(int64_t lead) const {
        const auto earliest = smooth && lastPresent ? lastPresent + whole * 3 / 4 : 0;
        return std::max(next - lead, earliest);
    }
    void start(int64_t now, bool discontinuity) {
        if (!next || discontinuity || now - next >= whole) reset(now);
    }

    // Phase lock to the source timeline. Using only max(now, due) after a
    // short stall lets every later group drift by the same amount.
    void startScheduled(int64_t now, int64_t due, bool discontinuity) {
        if (!next || discontinuity || due-next >= whole) {
            if (discontinuity) lastPresent = 0;
            reset(std::max(now,due));
            return;
        }
        if (now > next+whole*2) {
            reset(now);
        }
        // Bounded debt is repaid over future ticks. Never immediately burst
        // an entire late batch when resuming from a hold.
        if (next > due + whole / 6) debt = std::min(next - due, whole * 6);
    }

    // Called after waits and locks. Never discard an original to catch up.
    // In a late interpolated group keep at least its most recent image.
    int recover(int64_t now, int index, int count) {
        const auto late = now - next;
        // A single brief stall should not throw away the next interpolated
        // frame. Repay it gradually. For sustained overload use normal drops.
        if (smooth && late >= whole / 2 && late < whole + whole/2 && !debt) {
            reset(now);
            debt = late;
            return index;
        }
        if (late < whole) return index;
        reset(now);
        return index == 0 ? 0 : index + int(std::min<int64_t>(late / whole, count - index - 1));
    }

    void advance(int64_t presented) {
        lastPresent = presented;
        // A delayed Present must not be followed by a burst of immediate flips.
        if (presented - next >= whole) {
            const auto lag = presented - next;
            reset(presented);
            if (smooth && lag < whole * 4) debt = lag;
        }
        const auto correction = std::min(debt, whole / 16);
        next += whole - correction;
        debt -= correction;
        remainder += fraction;
        if (remainder >= rate) {
            ++next;
            remainder -= rate;
        }
    }
};

} // namespace pane
