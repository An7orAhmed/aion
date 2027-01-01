const PREFIXES: [(&str, f64); 11] = [
  ("T", 1e12),
  ("G", 1e9),
  ("M", 1e6),
  ("k", 1e3),
  ("K", 1e3),
  ("m", 1e-3),
  ("u", 1e-6),
  ("µ", 1e-6),
  ("n", 1e-9),
  ("p", 1e-12),
  ("f", 1e-15),
];

const UNITS: [&str; 11] = ["", "ohms", "ohm", "Ω", "Hz", "F", "H", "V", "A", "W", "s"];

fn take_digits(text: &str) -> (&str, &str) {
  let end = text
    .find(|c: char| !c.is_ascii_digit())
    .unwrap_or(text.len());
  text.split_at(end)
}

fn take_prefix(text: &str) -> (f64, &str) {
  if text
    .get(..3)
    .is_some_and(|head| head.eq_ignore_ascii_case("meg"))
  {
    return (1e6, &text[3..]);
  }
  PREFIXES
    .iter()
    .find_map(|(prefix, scale)| text.strip_prefix(prefix).map(|rest| (*scale, rest)))
    .unwrap_or((1.0, text))
}

fn is_unit(text: &str) -> bool {
  UNITS.contains(&text)
}

pub fn parse_si(input: &str) -> Option<f64> {
  let text = input.trim();
  let (sign, text) = match text.as_bytes().first() {
    Some(b'-') => (-1.0, &text[1..]),
    Some(b'+') => (1.0, &text[1..]),
    _ => (1.0, text),
  };
  let (whole, rest) = take_digits(text);
  let (fraction, rest) = match rest.strip_prefix('.') {
    Some(after) => take_digits(after),
    None => ("", rest),
  };
  if whole.is_empty() && fraction.is_empty() {
    return None;
  }
  let mut mantissa = format!(
    "{}.{}",
    if whole.is_empty() { "0" } else { whole },
    fraction
  );
  let mut rest = rest;
  if let Some(after) = rest.strip_prefix(['e', 'E']) {
    let (exp_sign, after) = match after.as_bytes().first() {
      Some(b'-') => ("-", &after[1..]),
      Some(b'+') => ("", &after[1..]),
      _ => ("", after),
    };
    let (digits, after) = take_digits(after);
    if digits.is_empty() {
      return None;
    }
    mantissa = format!("{mantissa}e{exp_sign}{digits}");
    rest = after;
  }
  let rest = rest.trim_start();
  let (scale, rest) = take_prefix(rest);
  let mut rest = rest;
  if scale != 1.0 && fraction.is_empty() && !mantissa.contains('e') {
    let (tail, after) = take_digits(rest);
    if !tail.is_empty() {
      mantissa = format!("{whole}.{tail}");
      rest = after;
    }
  }
  let rest = rest.trim();
  if !is_unit(rest) {
    return None;
  }
  let value: f64 = mantissa.parse().ok()?;
  Some(sign * value * scale)
}

#[cfg(test)]
mod tests {
  use super::parse_si;

  #[test]
  fn matches_shared_fixture() {
    let path = concat!(
      env!("CARGO_MANIFEST_DIR"),
      "/../../../library/fixtures/si-values.json"
    );
    let text = std::fs::read_to_string(path).unwrap();
    let mut checked = 0;
    for line in text.lines().filter(|line| line.contains("\"input\"")) {
      let input = line
        .split("\"input\": \"")
        .nth(1)
        .unwrap()
        .split('"')
        .next()
        .unwrap();
      let raw = line
        .split("\"value\": ")
        .nth(1)
        .unwrap()
        .trim_end_matches([' ', '}', ',']);
      let expected: Option<f64> = if raw == "null" {
        None
      } else {
        Some(raw.parse().unwrap())
      };
      let actual = parse_si(input);
      match (expected, actual) {
        (None, None) => {}
        (Some(want), Some(got)) => assert!(
          (want - got).abs() <= want.abs() * 1e-12,
          "{input}: {got} != {want}"
        ),
        _ => panic!("{input}: got {actual:?}, want {expected:?}"),
      }
      checked += 1;
    }
    assert!(checked > 30);
  }
}
