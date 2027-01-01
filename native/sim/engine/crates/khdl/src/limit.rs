#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LimitKind {
  Pnjlim,
  Fetlim,
}

impl LimitKind {
  pub fn from_name(name: &str) -> Option<(LimitKind, usize)> {
    match name {
      "pnjlim" => Some((LimitKind::Pnjlim, 2)),
      "fetlim" => Some((LimitKind::Fetlim, 1)),
      _ => None,
    }
  }

  pub fn apply(self, new: f64, old: f64, args: &[f64]) -> f64 {
    match self {
      LimitKind::Pnjlim => pnjlim(new, old, args[0], args[1]),
      LimitKind::Fetlim => fetlim(new, old, args[0]),
    }
  }
}

pub fn pnjlim(new: f64, old: f64, vt: f64, vcrit: f64) -> f64 {
  if new <= vcrit || (new - old).abs() <= 2.0 * vt {
    return new;
  }
  if old > 0.0 {
    let arg = 1.0 + (new - old) / vt;
    if arg > 0.0 {
      old + vt * arg.ln()
    } else {
      vcrit
    }
  } else {
    vt * (new / vt).ln()
  }
}

pub fn fetlim(new: f64, old: f64, vto: f64) -> f64 {
  let high_step = (2.0 * (old - vto)).abs() + 2.0;
  let low_step = (old - vto).abs() + 1.0;
  let on_threshold = vto + 3.5;
  let delta = new - old;
  if old >= vto {
    if old >= on_threshold {
      if delta <= 0.0 {
        if new >= on_threshold {
          if -delta > low_step {
            return old - low_step;
          }
          return new;
        }
        return new.max(vto + 2.0);
      }
      if delta >= high_step {
        return old + high_step;
      }
      return new;
    }
    if delta <= 0.0 {
      return new.max(vto - 0.5);
    }
    return new.min(vto + 4.0);
  }
  if delta <= 0.0 {
    if -delta > high_step {
      return old - high_step;
    }
    return new;
  }
  let edge = vto + 0.5;
  if new <= edge {
    if delta > low_step {
      return old + low_step;
    }
    return new;
  }
  edge
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn pnjlim_compresses_large_forward_steps() {
    assert_eq!(pnjlim(0.3, 0.0, 0.025, 0.6), 0.3);
    let limited = pnjlim(5.0, 0.0, 0.025, 0.6);
    assert!((limited - 0.025 * (5.0f64 / 0.025).ln()).abs() < 1e-12);
    let from_on = pnjlim(5.0, 0.7, 0.025, 0.6);
    assert!(from_on > 0.7 && from_on < 0.9);
  }

  #[test]
  fn fetlim_bounds_gate_steps() {
    assert_eq!(fetlim(20.0, 0.0, 1.0), 1.5);
    assert_eq!(fetlim(-20.0, 6.0, 1.0), 3.0);
    assert_eq!(fetlim(2.0, 1.5, 1.0), 2.0);
  }
}
