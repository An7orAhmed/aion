use mcu_core::parse_segments;

const DATA_SPACE: u32 = 0x80_0000;

pub fn parse_hex(text: &str) -> Result<Vec<u8>, String> {
  let mut memory = Vec::new();
  for segment in parse_segments(text)?.into_iter().filter(|segment| segment.address < DATA_SPACE) {
    let start = segment.address as usize;
    let end = start + segment.bytes.len();
    if end > memory.len() {
      memory.resize(end, 0xFF);
    }
    memory[start..end].copy_from_slice(&segment.bytes);
  }
  Ok(memory)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn reads_records() {
    let memory = parse_hex(":020000000C945E\n:0400020001020304F0\n:00000001FF\n").unwrap();
    assert_eq!(memory, vec![0x0C, 0x94, 1, 2, 3, 4]);
    assert!(parse_hex(":0100000000FE\n").is_err());
  }
}
