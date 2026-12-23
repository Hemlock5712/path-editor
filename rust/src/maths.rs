//! Angle and length helpers (Java's `Angles`).

use std::f64::consts::PI;

const TWO_PI: f64 = 2.0 * PI;

/// Wraps an angle to (-π, π].
pub fn wrap(radians: f64) -> f64 {
    let r = radians - TWO_PI * ((radians + PI) / TWO_PI).floor();
    if r <= -PI { r + TWO_PI } else { r }
}

pub fn atan2(y: f64, x: f64) -> f64 {
    libm::atan2(y, x)
}

pub fn sin(x: f64) -> f64 {
    let Some((n, y0, y1)) = reduce(x) else { return libm::sin(x) };
    match n & 3 {
        0 => kernel_sin(y0, y1),
        1 => kernel_cos(y0, y1),
        2 => -kernel_sin(y0, y1),
        _ => -kernel_cos(y0, y1),
    }
}

/// Both at once, the same bits as each alone.
pub(crate) fn sin_cos(x: f64) -> (f64, f64) {
    let Some((n, y0, y1)) = reduce(x) else { return (libm::sin(x), libm::cos(x)) };
    let (s, c) = (kernel_sin(y0, y1), kernel_cos(y0, y1));
    match n & 3 {
        0 => (s, c),
        1 => (c, -s),
        2 => (-s, -c),
        _ => (-c, s),
    }
}

pub fn cos(x: f64) -> f64 {
    let Some((n, y0, y1)) = reduce(x) else { return libm::cos(x) };
    match n & 3 {
        0 => kernel_cos(y0, y1),
        1 => -kernel_sin(y0, y1),
        2 => -kernel_cos(y0, y1),
        _ => kernel_sin(y0, y1),
    }
}

// sin and cos as the original fdlibm works them out, which is what Java's StrictMath and V8 do. The libm crate's
// come from FreeBSD's later version, whose last bit differs now and then; that is enough to flip a threshold in
// the speed plan and move an acceleration by 1e-7.

fn high_word(x: f64) -> u32 {
    (x.to_bits() >> 32) as u32
}

/// x − n·π/2 as (n, head, tail), for |x| up to about 8e5; None beyond (or not finite).
fn reduce(x: f64) -> Option<(i32, f64, f64)> {
    const PIO2_1: f64 = f64::from_bits(0x3FF921FB_54400000);
    const PIO2_1T: f64 = f64::from_bits(0x3DD0B461_1A626331);
    const PIO2_2: f64 = f64::from_bits(0x3DD0B461_1A600000);
    const PIO2_2T: f64 = f64::from_bits(0x3BA3198A_2E037073);
    const PIO2_3: f64 = f64::from_bits(0x3BA3198A_2E000000);
    const PIO2_3T: f64 = f64::from_bits(0x397B839A_252049C1);
    let ix = high_word(x) & 0x7fff_ffff;
    if ix <= 0x3fe9_21fb {
        return Some((0, x, 0.0));
    }
    if ix > 0x4139_21fb {
        return None;
    }
    let t = x.abs();
    let n = (t * std::f64::consts::FRAC_2_PI + 0.5) as i32;
    let f = n as f64;
    let mut r = t - f * PIO2_1;
    let mut w = f * PIO2_1T;
    let mut y0 = r - w;
    // bits lost to cancellation: go round again with more of π/2
    let lost = |y: f64| (ix >> 20) as i32 - ((high_word(y) >> 20) & 0x7ff) as i32;
    let near_multiple = n >= 32 || ix == high_word(f * std::f64::consts::FRAC_PI_2);
    if near_multiple && lost(y0) > 16 {
        let t = r;
        w = f * PIO2_2;
        r = t - w;
        w = f * PIO2_2T - ((t - r) - w);
        y0 = r - w;
        if lost(y0) > 49 {
            let t = r;
            w = f * PIO2_3;
            r = t - w;
            w = f * PIO2_3T - ((t - r) - w);
            y0 = r - w;
        }
    }
    let y1 = (r - y0) - w;
    Some(if x < 0.0 { (-n, -y0, -y1) } else { (n, y0, y1) })
}

fn kernel_sin(x: f64, y: f64) -> f64 {
    const S1: f64 = f64::from_bits(0xBFC55555_55555549);
    const S2: f64 = f64::from_bits(0x3F811111_1110F8A6);
    const S3: f64 = f64::from_bits(0xBF2A01A0_19C161D5);
    const S4: f64 = f64::from_bits(0x3EC71DE3_57B1FE7D);
    const S5: f64 = f64::from_bits(0xBE5AE5E6_8A2B9CEB);
    const S6: f64 = f64::from_bits(0x3DE5D93A_5ACFD57C);
    if high_word(x) & 0x7fff_ffff < 0x3e40_0000 {
        return x;
    }
    let z = x * x;
    let v = z * x;
    let r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
    if y == 0.0 { x + v * (S1 + z * r) } else { x - ((z * (0.5 * y - v * r) - y) - v * S1) }
}

fn kernel_cos(x: f64, y: f64) -> f64 {
    const C1: f64 = f64::from_bits(0x3FA55555_5555554C);
    const C2: f64 = f64::from_bits(0xBF56C16C_16C15177);
    const C3: f64 = f64::from_bits(0x3EFA01A0_19CB1590);
    const C4: f64 = f64::from_bits(0xBE927E4F_809C52AD);
    const C5: f64 = f64::from_bits(0x3E21EE9E_BDB4B1C4);
    const C6: f64 = f64::from_bits(0xBDA8FAE9_BE8838D4);
    let ix = high_word(x) & 0x7fff_ffff;
    if ix < 0x3e40_0000 {
        return 1.0;
    }
    let z = x * x;
    let r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
    if ix < 0x3FD3_3333 {
        return 1.0 - (0.5 * z - (z * r - x * y));
    }
    let qx = if ix > 0x3fe9_0000 { 0.28125 } else { f64::from_bits(((ix - 0x0020_0000) as u64) << 32) };
    let hz = 0.5 * z - qx;
    let a = 1.0 - qx;
    a - (hz - (z * r - x * y))
}

/// √(x² + y²) without `Math.hypot`'s overflow guard, which a field a few metres across never needs.
#[inline]
pub fn hypot(x: f64, y: f64) -> f64 {
    (x * x + y * y).sqrt()
}

/// The minimum-jerk blend 10τ³ − 15τ⁴ + 6τ⁵ on [0, 1].
pub fn smoothstep5(tau: f64) -> f64 {
    tau * tau * tau * (10.0 + tau * (-15.0 + tau * 6.0))
}

/// d/dτ of [`smoothstep5`].
pub fn smoothstep5_slope(tau: f64) -> f64 {
    let k = tau * (1.0 - tau);
    30.0 * k * k
}

/// d²/dτ² of [`smoothstep5`].
pub fn smoothstep5_bend(tau: f64) -> f64 {
    60.0 * tau * (1.0 - tau) * (1.0 - 2.0 * tau)
}
