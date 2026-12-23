//! The robot numbers the plan uses. See Java's `RobotConfig`.

use crate::PathError;
use std::f64::consts::{PI, SQRT_2};

const GRAVITY: f64 = 9.81;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Motor {
    pub nominal_volts: f64,
    pub stall_torque: f64,
    pub stall_current: f64,
    /// rad/s
    pub free_speed: f64,
}

pub const KRAKEN_X60_FOC: Motor =
    Motor { nominal_volts: 12.0, stall_torque: 9.362, stall_current: 476.1, free_speed: 5785.0 * 2.0 * PI / 60.0 };

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RobotConfig {
    pub mass_kg: f64,
    pub moment_of_inertia: f64,
    pub module_radius: f64,
    pub wheel_radius: f64,
    pub drive_gear_ratio: f64,
    pub motor: Motor,
    pub motor_count: u32,
    pub stator_limit_amps: f64,
    pub friction_coefficient: f64,
    /// NaN = the motor's free speed.
    pub max_wheel_speed: f64,
    /// +∞ = 540°/s.
    pub max_spin: f64,
    /// +∞ = 720°/s².
    pub max_spin_accel: f64,
    /// 0 = no tipping limit.
    pub center_of_mass_height: f64,
    /// NaN = a square base.
    pub tip_distance: f64,
    pub traction_share: f64,
}

impl Default for RobotConfig {
    fn default() -> Self {
        Self {
            mass_kg: 60.0,
            moment_of_inertia: 6.0,
            module_radius: (0.29f64 * 0.29 + 0.29 * 0.29).sqrt(),
            wheel_radius: 0.0508,
            drive_gear_ratio: 6.75,
            motor: KRAKEN_X60_FOC,
            motor_count: 4,
            stator_limit_amps: 120.0,
            friction_coefficient: 1.5,
            max_wheel_speed: f64::NAN,
            max_spin: f64::INFINITY,
            max_spin_accel: f64::INFINITY,
            center_of_mass_height: 0.2,
            tip_distance: f64::NAN,
            traction_share: 0.9,
        }
    }
}

impl RobotConfig {
    pub fn validate(&self) -> Result<(), PathError> {
        let positive = [self.mass_kg, self.moment_of_inertia, self.module_radius, self.wheel_radius,
            self.drive_gear_ratio, self.stator_limit_amps, self.friction_coefficient, self.max_spin,
            self.max_spin_accel];
        let bad = positive.iter().any(|v| !(*v > 0.0))
            || self.motor_count < 1
            || self.max_wheel_speed <= 0.0
            || !(self.center_of_mass_height >= 0.0 && self.center_of_mass_height.is_finite())
            || self.tip_distance <= 0.0
            || !(self.traction_share > 0.0 && self.traction_share <= 1.0);
        if bad { Err(PathError("bad robot numbers".into())) } else { Ok(()) }
    }

    /// The most the robot accelerates or corners: a share of grip or tipping, whichever comes first.
    pub fn traction(&self) -> f64 {
        let grip = self.friction_coefficient * GRAVITY;
        let tip_distance = if self.tip_distance.is_nan() { self.module_radius / SQRT_2 } else { self.tip_distance };
        let tip = if self.center_of_mass_height > 0.0 {
            GRAVITY * tip_distance / self.center_of_mass_height
        } else {
            f64::INFINITY
        };
        self.traction_share * grip.min(tip)
    }

    pub fn spin_cap(&self) -> f64 {
        if self.max_spin.is_finite() { self.max_spin } else { 540f64.to_radians() }
    }

    pub fn planned_spin_accel(&self) -> f64 {
        self.traction_share * if self.max_spin_accel.is_finite() { self.max_spin_accel } else { 720f64.to_radians() }
    }

    pub fn wheel_speed_cap(&self) -> f64 {
        if self.max_wheel_speed.is_nan() {
            self.motor.free_speed / self.drive_gear_ratio * self.wheel_radius
        } else {
            self.max_wheel_speed
        }
    }

    /// I / (m·r), metres.
    pub fn spin_lever(&self) -> f64 {
        self.moment_of_inertia / (self.mass_kg * self.module_radius)
    }

    /// The most the motors can add with the wheels rolling at `wheel_speed`.
    pub fn drive_accel(&self, wheel_speed: f64) -> f64 {
        let m = &self.motor;
        let motor_speed = wheel_speed / self.wheel_radius * self.drive_gear_ratio;
        let amps = (m.nominal_volts - motor_speed / (m.free_speed / m.nominal_volts)) / (m.nominal_volts / m.stall_current);
        self.force_per_amp() * amps.max(0.0).min(self.stator_limit_amps) / self.mass_kg
    }

    pub fn brake_accel(&self) -> f64 {
        self.force_per_amp() * self.stator_limit_amps / self.mass_kg
    }

    fn force_per_amp(&self) -> f64 {
        self.motor_count as f64 * (self.motor.stall_torque / self.motor.stall_current) * self.drive_gear_ratio
            / self.wheel_radius
    }
}
