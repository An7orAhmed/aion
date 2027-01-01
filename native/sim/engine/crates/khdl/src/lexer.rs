use crate::diagnostic::{Diagnostics, Span};
use crate::logic::{Bit, Logic, MAX_WIDTH};

#[derive(Clone, Debug, PartialEq)]
pub enum Tok {
  Ident(String),
  System(String),
  Directive(String),
  Number { value: f64, integer: bool },
  Bits { value: Logic, sized: bool },
  Str(String),
  LParen,
  RParen,
  LBracket,
  RBracket,
  LBrace,
  ListOpen,
  RBrace,
  Comma,
  Semi,
  Colon,
  Question,
  Dot,
  Hash,
  At,
  AttrOpen,
  AttrClose,
  Contribute,
  Plus,
  Minus,
  Star,
  Slash,
  Percent,
  Power,
  Lt,
  Le,
  Gt,
  Ge,
  EqEq,
  NotEq,
  CaseEq,
  CaseNe,
  Nand,
  Nor,
  Xnor,
  AndAnd,
  OrOr,
  Bang,
  Tilde,
  Amp,
  Pipe,
  Caret,
  Assign,
  Shl,
  Shr,
  Eof,
}

#[derive(Clone, Debug)]
pub struct Token {
  pub tok: Tok,
  pub span: Span,
}

const SCALES: [(u8, f64); 11] = [
  (b'T', 1e12),
  (b'G', 1e9),
  (b'M', 1e6),
  (b'K', 1e3),
  (b'k', 1e3),
  (b'm', 1e-3),
  (b'u', 1e-6),
  (b'n', 1e-9),
  (b'p', 1e-12),
  (b'f', 1e-15),
  (b'a', 1e-18),
];

const PUNCT: [(&str, Tok); 45] = [
  ("===", Tok::CaseEq),
  ("!==", Tok::CaseNe),
  ("~&", Tok::Nand),
  ("~|", Tok::Nor),
  ("~^", Tok::Xnor),
  ("^~", Tok::Xnor),
  ("'{", Tok::ListOpen),
  ("(*", Tok::AttrOpen),
  ("*)", Tok::AttrClose),
  ("<+", Tok::Contribute),
  ("**", Tok::Power),
  ("<=", Tok::Le),
  (">=", Tok::Ge),
  ("==", Tok::EqEq),
  ("!=", Tok::NotEq),
  ("&&", Tok::AndAnd),
  ("||", Tok::OrOr),
  ("<<", Tok::Shl),
  (">>", Tok::Shr),
  ("(", Tok::LParen),
  (")", Tok::RParen),
  ("[", Tok::LBracket),
  ("]", Tok::RBracket),
  ("{", Tok::LBrace),
  ("}", Tok::RBrace),
  (",", Tok::Comma),
  (";", Tok::Semi),
  (":", Tok::Colon),
  ("?", Tok::Question),
  (".", Tok::Dot),
  ("#", Tok::Hash),
  ("@", Tok::At),
  ("+", Tok::Plus),
  ("-", Tok::Minus),
  ("*", Tok::Star),
  ("/", Tok::Slash),
  ("%", Tok::Percent),
  ("<", Tok::Lt),
  (">", Tok::Gt),
  ("!", Tok::Bang),
  ("~", Tok::Tilde),
  ("&", Tok::Amp),
  ("|", Tok::Pipe),
  ("^", Tok::Caret),
  ("=", Tok::Assign),
];

fn is_ident_start(byte: u8) -> bool {
  byte.is_ascii_alphabetic() || byte == b'_'
}

fn is_ident_continue(byte: u8) -> bool {
  byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'$'
}

pub fn lex(source: &str, diagnostics: &mut Diagnostics) -> Vec<Token> {
  let bytes = source.as_bytes();
  let mut tokens = Vec::new();
  let mut pos = 0;
  while pos < bytes.len() {
    let start = pos;
    let byte = bytes[pos];
    if byte.is_ascii_whitespace() {
      pos += 1;
      continue;
    }
    if source[pos..].starts_with("//") {
      pos = source[pos..]
        .find('\n')
        .map_or(bytes.len(), |offset| pos + offset);
      continue;
    }
    if source[pos..].starts_with("/*") {
      match source[pos + 2..].find("*/") {
        Some(offset) => pos += offset + 4,
        None => {
          diagnostics.error("Unclosed block comment", Span::new(start, start + 2));
          pos = bytes.len();
        }
      }
      continue;
    }
    let tok = if is_ident_start(byte) || byte == b'$' || byte == b'`' {
      pos += 1;
      while pos < bytes.len() && is_ident_continue(bytes[pos]) {
        pos += 1;
      }
      let text = &source[start + 1..pos];
      match byte {
        b'$' if text.is_empty() => {
          diagnostics.error("Expected a name after $", Span::new(start, pos));
          continue;
        }
        b'$' => Tok::System(text.to_string()),
        b'`' => Tok::Directive(text.to_string()),
        _ => Tok::Ident(source[start..pos].to_string()),
      }
    } else if byte.is_ascii_digit()
      || (byte == b'.' && bytes.get(pos + 1).is_some_and(u8::is_ascii_digit))
    {
      let (tok, end) = lex_number(source, pos, diagnostics);
      pos = end;
      tok
    } else if byte == b'\'' && bytes.get(pos + 1).copied().is_some_and(is_base) {
      let (tok, end) = lex_based(source, start, pos + 1, None, diagnostics);
      pos = end;
      tok
    } else if byte == b'"' {
      pos += 1;
      let mut text = String::new();
      loop {
        match bytes.get(pos) {
          None | Some(b'\n') => {
            diagnostics.error("Unclosed string", Span::new(start, pos));
            break;
          }
          Some(b'"') => {
            pos += 1;
            break;
          }
          Some(b'\\') if pos + 1 < bytes.len() => {
            text.push(match bytes[pos + 1] {
              b'n' => '\n',
              b't' => '\t',
              other => other as char,
            });
            pos += 2;
          }
          Some(_) => {
            let ch = source[pos..].chars().next().unwrap();
            text.push(ch);
            pos += ch.len_utf8();
          }
        }
      }
      Tok::Str(text)
    } else if let Some((text, tok)) = PUNCT
      .iter()
      .find(|(text, _)| source[pos..].starts_with(text))
    {
      pos += text.len();
      tok.clone()
    } else {
      let ch = source[pos..].chars().next().unwrap();
      pos += ch.len_utf8();
      diagnostics.error(
        format!("Unexpected character '{ch}'"),
        Span::new(start, pos),
      );
      continue;
    };
    tokens.push(Token {
      tok,
      span: Span::new(start, pos),
    });
  }
  tokens.push(Token {
    tok: Tok::Eof,
    span: Span::new(bytes.len(), bytes.len()),
  });
  tokens
}

fn lex_number(source: &str, start: usize, diagnostics: &mut Diagnostics) -> (Tok, usize) {
  let bytes = source.as_bytes();
  let mut pos = start;
  let digits = |pos: &mut usize| {
    while *pos < bytes.len() && (bytes[*pos].is_ascii_digit() || bytes[*pos] == b'_') {
      *pos += 1;
    }
  };
  digits(&mut pos);
  let mut integer = true;
  if bytes.get(pos) == Some(&b'.') && bytes.get(pos + 1).is_some_and(u8::is_ascii_digit) {
    integer = false;
    pos += 1;
    digits(&mut pos);
  }
  if matches!(bytes.get(pos), Some(b'e' | b'E')) {
    let mut probe = pos + 1;
    if matches!(bytes.get(probe), Some(b'+' | b'-')) {
      probe += 1;
    }
    if bytes.get(probe).is_some_and(u8::is_ascii_digit) {
      integer = false;
      pos = probe;
      digits(&mut pos);
    }
  }
  let text: String = source[start..pos].chars().filter(|ch| *ch != '_').collect();
  let mut value: f64 = text.parse().unwrap_or(0.0);
  if integer && bytes.get(pos) == Some(&b'\'') && bytes.get(pos + 1).copied().is_some_and(is_base) {
    let width = value as u32;
    if width == 0 || width > MAX_WIDTH {
      diagnostics.error(
        format!("Width must be 1 to {MAX_WIDTH}"),
        Span::new(start, pos),
      );
    }
    return lex_based(source, start, pos + 1, Some(width.clamp(1, MAX_WIDTH)), diagnostics);
  }
  if let Some((_, scale)) = SCALES
    .iter()
    .find(|(letter, _)| bytes.get(pos) == Some(letter))
    && !bytes.get(pos + 1).copied().is_some_and(is_ident_continue)
  {
    value *= scale;
    integer = false;
    pos += 1;
  }
  if bytes.get(pos).copied().is_some_and(is_ident_continue) {
    let end = (pos..bytes.len())
      .find(|index| !is_ident_continue(bytes[*index]))
      .unwrap_or(bytes.len());
    diagnostics.error(
      format!("Bad number '{}'", &source[start..end]),
      Span::new(start, end),
    );
    pos = end;
  }
  (Tok::Number { value, integer }, pos)
}

fn is_base(byte: u8) -> bool {
  matches!(byte.to_ascii_lowercase(), b'b' | b'o' | b'd' | b'h' | b's')
}

fn lex_based(
  source: &str,
  start: usize,
  base_at: usize,
  width: Option<u32>,
  diagnostics: &mut Diagnostics,
) -> (Tok, usize) {
  let bytes = source.as_bytes();
  let mut pos = base_at;
  if bytes[pos].eq_ignore_ascii_case(&b's') {
    pos += 1;
  }
  let radix_bits = match bytes.get(pos).map(u8::to_ascii_lowercase) {
    Some(b'b') => 1,
    Some(b'o') => 3,
    Some(b'h') => 4,
    Some(b'd') => 0,
    _ => {
      diagnostics.error("Expected a base b, o, d or h", Span::new(start, pos + 1));
      return (Tok::Bits { value: Logic::x(1), sized: false }, pos);
    }
  };
  pos += 1;
  while bytes.get(pos).is_some_and(|byte| *byte == b' ') {
    pos += 1;
  }
  let digits_start = pos;
  while bytes.get(pos).copied().is_some_and(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'?') {
    pos += 1;
  }
  let digits: Vec<char> = source[digits_start..pos].chars().filter(|ch| *ch != '_').collect();
  let span = Span::new(start, pos);
  let fail = |diagnostics: &mut Diagnostics, message: &str| {
    diagnostics.error(message.to_string(), span);
    (Tok::Bits { value: Logic::x(width.unwrap_or(32)), sized: width.is_some() }, pos)
  };
  if digits.is_empty() {
    return fail(diagnostics, "Expected digits after the base");
  }
  let mut bits: Vec<Bit> = Vec::new();
  if radix_bits == 0 {
    if digits.len() == 1 && let Some(bit @ (Bit::X | Bit::Z)) = Bit::from_char(digits[0]) {
      bits.push(bit);
    } else {
      let text: String = digits.iter().collect();
      let Ok(number) = text.parse::<u64>() else {
        return fail(diagnostics, "Bad decimal digits");
      };
      bits = (0..64).rev().map(|index| if (number >> index) & 1 == 1 { Bit::One } else { Bit::Zero }).collect();
    }
  } else {
    for ch in &digits {
      if let Some(bit @ (Bit::X | Bit::Z)) = Bit::from_char(*ch) {
        bits.extend(std::iter::repeat_n(bit, radix_bits));
        continue;
      }
      let Some(digit) = ch.to_digit(1 << radix_bits) else {
        return fail(diagnostics, &format!("Bad digit '{ch}'"));
      };
      bits.extend((0..radix_bits).rev().map(|index| if (digit >> index) & 1 == 1 { Bit::One } else { Bit::Zero }));
    }
  }
  let size = width.unwrap_or(32);
  let fill = match bits.first() {
    Some(bit @ (Bit::X | Bit::Z)) => *bit,
    _ => Bit::Zero,
  };
  let mut value = Logic::filled(fill, size);
  for (index, bit) in bits.iter().rev().enumerate().take(size as usize) {
    value = value.with(index as u32, *bit);
  }
  (Tok::Bits { value, sized: width.is_some() }, pos)
}

#[cfg(test)]
mod tests {
  use super::*;

  fn kinds(source: &str) -> Vec<Tok> {
    let mut diagnostics = Diagnostics::default();
    let tokens = lex(source, &mut diagnostics);
    assert!(diagnostics.is_empty(), "{:?}", diagnostics.resolve(source));
    tokens.into_iter().map(|token| token.tok).collect()
  }

  #[test]
  fn lexes_contribution_with_scaled_number() {
    assert_eq!(
      kinds("I(p, n) <+ V(p,n) / 4.7k; // load"),
      vec![
        Tok::Ident("I".into()),
        Tok::LParen,
        Tok::Ident("p".into()),
        Tok::Comma,
        Tok::Ident("n".into()),
        Tok::RParen,
        Tok::Contribute,
        Tok::Ident("V".into()),
        Tok::LParen,
        Tok::Ident("p".into()),
        Tok::Comma,
        Tok::Ident("n".into()),
        Tok::RParen,
        Tok::Slash,
        Tok::Number {
          value: 4700.0,
          integer: false
        },
        Tok::Semi,
        Tok::Eof,
      ]
    );
  }

  #[test]
  fn lexes_attributes_directives_and_system_names() {
    assert_eq!(
      kinds("`include \"disciplines.vams\" (* units=\"Ohm\" *) $temperature 1e-3 2 /* x */ **"),
      vec![
        Tok::Directive("include".into()),
        Tok::Str("disciplines.vams".into()),
        Tok::AttrOpen,
        Tok::Ident("units".into()),
        Tok::Assign,
        Tok::Str("Ohm".into()),
        Tok::AttrClose,
        Tok::System("temperature".into()),
        Tok::Number {
          value: 1e-3,
          integer: false
        },
        Tok::Number {
          value: 2.0,
          integer: true
        },
        Tok::Power,
        Tok::Eof,
      ]
    );
  }

  #[test]
  fn lexes_based_literals_and_case_operators() {
    let tokens = kinds("4'b10x1 8'hF_f 'd7 3'bz === ~^ ^~ ~& !==");
    let bits = |index: usize| match &tokens[index] {
      Tok::Bits { value, sized } => (value.text(), *sized),
      other => panic!("{other:?}"),
    };
    assert_eq!(bits(0), ("10x1".into(), true));
    assert_eq!(bits(1), ("11111111".into(), true));
    assert_eq!(bits(2).0.len(), 32);
    assert!(!bits(2).1);
    assert_eq!(bits(3).0, "zzz");
    assert_eq!(&tokens[4..9], &[Tok::CaseEq, Tok::Xnor, Tok::Xnor, Tok::Nand, Tok::CaseNe]);
  }

  #[test]
  fn reports_bad_input_with_position() {
    let source = "real x;\n  x = 3q + 1 \u{00a7};";
    let mut diagnostics = Diagnostics::default();
    lex(source, &mut diagnostics);
    let list = diagnostics.resolve(source);
    assert_eq!(list.len(), 2);
    assert_eq!((list[0].line, list[0].column), (2, 7));
    assert!(list[0].message.contains("3q"));
    assert_eq!((list[1].line, list[1].column), (2, 14));
  }
}
