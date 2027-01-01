#[derive(Clone, Debug, PartialEq)]
pub struct Segment {
  pub address: u32,
  pub bytes: Vec<u8>,
}

fn byte_at(text: &str, index: usize) -> Option<u8> {
  text.get(index..index + 2).and_then(|pair| u8::from_str_radix(pair, 16).ok())
}

pub fn parse_segments(text: &str) -> Result<Vec<Segment>, String> {
  let mut segments: Vec<Segment> = Vec::new();
  let mut base = 0u32;
  for (number, line) in text.lines().enumerate() {
    let line = line.trim();
    if line.is_empty() {
      continue;
    }
    let fail = || format!("Bad HEX line {}", number + 1);
    let body = line.strip_prefix(':').ok_or_else(fail)?;
    if body.len() % 2 != 0 || body.len() < 10 {
      return Err(fail());
    }
    let bytes = (0..body.len() / 2)
      .map(|index| byte_at(body, index * 2))
      .collect::<Option<Vec<u8>>>()
      .ok_or_else(fail)?;
    let count = bytes[0] as usize;
    if bytes.len() != count + 5 {
      return Err(fail());
    }
    if bytes.iter().fold(0u8, |sum, &byte| sum.wrapping_add(byte)) != 0 {
      return Err(format!("Bad HEX checksum on line {}", number + 1));
    }
    let offset = (bytes[1] as u32) << 8 | bytes[2] as u32;
    let data = &bytes[4..4 + count];
    let word = || (data[0] as u32) << 8 | data[1] as u32;
    match bytes[3] {
      0 => {
        let address = base.wrapping_add(offset);
        match segments.last_mut() {
          Some(last) if last.address as u64 + last.bytes.len() as u64 == address as u64 => last.bytes.extend_from_slice(data),
          _ => segments.push(Segment { address, bytes: data.to_vec() }),
        }
      }
      1 => break,
      2 if count == 2 => base = word() << 4,
      4 if count == 2 => base = word() << 16,
      3 | 5 => {}
      _ => return Err(fail()),
    }
  }
  segments.sort_by_key(|segment| segment.address);
  Ok(segments)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn reads_records_and_extended_addresses() {
    let segments = parse_segments(":020000000C945E\n:0400020001020304F0\n:020000040800F2\n:020000001122CB\n:00000001FF\n").unwrap();
    assert_eq!(segments[0], Segment { address: 0, bytes: vec![0x0C, 0x94, 1, 2, 3, 4] });
    assert_eq!(segments[1], Segment { address: 0x0800_0000, bytes: vec![0x11, 0x22] });
    assert!(parse_segments(":0100000000FE\n").is_err());
  }
}
