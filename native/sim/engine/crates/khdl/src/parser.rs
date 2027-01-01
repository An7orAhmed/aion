use crate::ast::*;
use crate::diagnostic::{Diagnostics, Span};
use crate::lexer::{Tok, Token};

const BUILTIN_INCLUDES: [&str; 2] = ["disciplines.vams", "constants.vams"];

pub struct Parser<'a> {
  tokens: Vec<Token>,
  pos: usize,
  diagnostics: &'a mut Diagnostics,
}

pub struct Failed;

type Parsed<T> = Result<T, Failed>;

fn binary_op(tok: &Tok) -> Option<(BinaryOp, u8)> {
  Some(match tok {
    Tok::OrOr => (BinaryOp::Or, 1),
    Tok::AndAnd => (BinaryOp::And, 2),
    Tok::Pipe => (BinaryOp::BitOr, 3),
    Tok::Caret => (BinaryOp::BitXor, 4),
    Tok::Xnor => (BinaryOp::BitXnor, 4),
    Tok::Amp => (BinaryOp::BitAnd, 5),
    Tok::EqEq => (BinaryOp::Eq, 6),
    Tok::NotEq => (BinaryOp::Ne, 6),
    Tok::CaseEq => (BinaryOp::CaseEq, 6),
    Tok::CaseNe => (BinaryOp::CaseNe, 6),
    Tok::Lt => (BinaryOp::Lt, 7),
    Tok::Le => (BinaryOp::Le, 7),
    Tok::Gt => (BinaryOp::Gt, 7),
    Tok::Ge => (BinaryOp::Ge, 7),
    Tok::Shl => (BinaryOp::Shl, 8),
    Tok::Shr => (BinaryOp::Shr, 8),
    Tok::Plus => (BinaryOp::Add, 9),
    Tok::Minus => (BinaryOp::Sub, 9),
    Tok::Star => (BinaryOp::Mul, 10),
    Tok::Slash => (BinaryOp::Div, 10),
    Tok::Percent => (BinaryOp::Rem, 10),
    Tok::Power => (BinaryOp::Pow, 11),
    _ => return None,
  })
}

fn port_items(
  direction: Direction,
  reg: bool,
  discipline: Option<Ident>,
  range: Option<BitRange>,
  names: Vec<(Ident, Option<Expr>)>,
) -> Vec<Item> {
  let plain: Vec<Ident> = names.iter().map(|(name, _)| name.clone()).collect();
  let initialized = names.iter().any(|(_, init)| init.is_some());
  let mut items = vec![Item::Ports {
    direction,
    names: plain.clone(),
    range: range.clone(),
    reg: reg && !initialized,
  }];
  if initialized {
    items.push(Item::Signals { kind: SignalKind::Reg, range, names });
  }
  if let Some(discipline) = discipline {
    items.push(Item::Nets { discipline, names: plain });
  }
  items
}

fn direction_of(tok: &Tok) -> Option<Direction> {
  match tok {
    Tok::Ident(name) if name == "input" => Some(Direction::Input),
    Tok::Ident(name) if name == "output" => Some(Direction::Output),
    Tok::Ident(name) if name == "inout" => Some(Direction::Inout),
    _ => None,
  }
}

const ITEM_KEYWORDS: [&str; 14] = [
  "endmodule",
  "analog",
  "parameter",
  "real",
  "integer",
  "electrical",
  "always",
  "initial",
  "assign",
  "wire",
  "reg",
  "input",
  "output",
  "inout",
];

fn describe(tok: &Tok) -> String {
  match tok {
    Tok::Ident(name) => format!("'{name}'"),
    Tok::System(name) => format!("'${name}'"),
    Tok::Directive(name) => format!("'`{name}'"),
    Tok::Number { .. } | Tok::Bits { .. } => "a number".into(),
    Tok::Str(_) => "a string".into(),
    Tok::Eof => "end of file".into(),
    other => format!("{other:?}"),
  }
}

impl<'a> Parser<'a> {
  pub fn new(tokens: Vec<Token>, diagnostics: &'a mut Diagnostics) -> Self {
    Self {
      tokens,
      pos: 0,
      diagnostics,
    }
  }

  fn peek(&self) -> &Tok {
    &self.tokens[self.pos].tok
  }

  fn peek_at(&self, offset: usize) -> &Tok {
    &self.tokens[(self.pos + offset).min(self.tokens.len() - 1)].tok
  }

  fn span(&self) -> Span {
    self.tokens[self.pos].span
  }

  fn previous_span(&self) -> Span {
    self.tokens[self.pos.saturating_sub(1)].span
  }

  fn bump(&mut self) -> Token {
    let token = self.tokens[self.pos].clone();
    if self.pos < self.tokens.len() - 1 {
      self.pos += 1;
    }
    token
  }

  fn at(&self, tok: &Tok) -> bool {
    self.peek() == tok
  }

  fn at_keyword(&self, keyword: &str) -> bool {
    matches!(self.peek(), Tok::Ident(name) if name == keyword)
  }

  fn eat(&mut self, tok: &Tok) -> bool {
    let found = self.at(tok);
    if found {
      self.bump();
    }
    found
  }

  fn eat_keyword(&mut self, keyword: &str) -> bool {
    let found = self.at_keyword(keyword);
    if found {
      self.bump();
    }
    found
  }

  fn fail<T>(&mut self, message: impl Into<String>, span: Span) -> Parsed<T> {
    self.diagnostics.error(message, span);
    Err(Failed)
  }

  fn expect(&mut self, tok: Tok, what: &str) -> Parsed<Span> {
    if self.at(&tok) {
      return Ok(self.bump().span);
    }
    let found = describe(self.peek());
    let span = self.span();
    self.fail(format!("Expected {what}, found {found}"), span)
  }

  fn expect_keyword(&mut self, keyword: &str) -> Parsed<Span> {
    if self.at_keyword(keyword) {
      return Ok(self.bump().span);
    }
    let found = describe(self.peek());
    let span = self.span();
    self.fail(format!("Expected '{keyword}', found {found}"), span)
  }

  fn ident(&mut self, what: &str) -> Parsed<Ident> {
    if let Tok::Ident(name) = self.peek().clone() {
      let span = self.bump().span;
      return Ok(Ident { name, span });
    }
    let found = describe(self.peek());
    let span = self.span();
    self.fail(format!("Expected {what}, found {found}"), span)
  }

  fn ident_list(&mut self, what: &str) -> Parsed<Vec<Ident>> {
    let mut names = vec![self.ident(what)?];
    while self.eat(&Tok::Comma) {
      names.push(self.ident(what)?);
    }
    Ok(names)
  }

  fn skip_past(&mut self, stops: &[&str]) {
    loop {
      match self.peek() {
        Tok::Eof => return,
        Tok::Semi => {
          self.bump();
          return;
        }
        Tok::Ident(name) if stops.contains(&name.as_str()) => return,
        _ => {
          self.bump();
        }
      }
    }
  }

  pub fn parse_file(&mut self) -> Vec<Module> {
    let mut modules = Vec::new();
    while !self.at(&Tok::Eof) {
      if let Tok::Directive(name) = self.peek().clone() {
        let span = self.bump().span;
        self.directive(&name, span);
        continue;
      }
      let attrs = match self.attributes() {
        Ok(attrs) => attrs,
        Err(Failed) => {
          self.skip_past(&["module"]);
          continue;
        }
      };
      if self.at_keyword("module") {
        if let Some(module) = self.module(attrs) {
          modules.push(module);
        }
      } else {
        let found = describe(self.peek());
        let span = self.span();
        self
          .diagnostics
          .error(format!("Expected 'module', found {found}"), span);
        self.bump();
        self.skip_past(&["module"]);
      }
    }
    modules
  }

  fn directive(&mut self, name: &str, span: Span) {
    match name {
      "include" => match self.peek().clone() {
        Tok::Str(file) => {
          let file_span = self.bump().span;
          if !BUILTIN_INCLUDES.contains(&file.as_str()) {
            self.diagnostics.error(
              format!("Only {} can be included", BUILTIN_INCLUDES.join(" and ")),
              file_span,
            );
          }
        }
        _ => self
          .diagnostics
          .error("Expected a file name after `include", span),
      },
      _ => self
        .diagnostics
        .error(format!("Directive `{name} is not supported"), span),
    }
  }

  fn attributes(&mut self) -> Parsed<Vec<Attr>> {
    let mut attrs = Vec::new();
    while self.eat(&Tok::AttrOpen) {
      if self.eat(&Tok::AttrClose) {
        continue;
      }
      loop {
        let name = self.ident("an attribute name")?;
        let value = if self.eat(&Tok::Assign) {
          match self.peek().clone() {
            Tok::Str(text) => {
              self.bump();
              AttrValue::Text(text)
            }
            Tok::Number { value, .. } => {
              self.bump();
              AttrValue::Number(value)
            }
            Tok::Minus => {
              self.bump();
              match self.peek().clone() {
                Tok::Number { value, .. } => {
                  self.bump();
                  AttrValue::Number(-value)
                }
                _ => {
                  let span = self.span();
                  return self.fail("Expected a number", span);
                }
              }
            }
            _ => {
              let span = self.span();
              return self.fail("Attribute values must be a string or a number", span);
            }
          }
        } else {
          AttrValue::Number(1.0)
        };
        attrs.push(Attr { name, value });
        if !self.eat(&Tok::Comma) {
          break;
        }
      }
      self.expect(Tok::AttrClose, "'*)'")?;
    }
    Ok(attrs)
  }

  fn module(&mut self, attrs: Vec<Attr>) -> Option<Module> {
    let start = self.bump().span;
    let mut items = Vec::new();
    let header = (|| -> Parsed<(Ident, Vec<Ident>)> {
      let name = self.ident("a module name")?;
      let mut ports = Vec::new();
      if self.eat(&Tok::LParen) {
        if direction_of(self.peek()).is_some() {
          self.ansi_ports(&mut ports, &mut items)?;
        } else if !self.at(&Tok::RParen) {
          ports = self.ident_list("a port name")?;
        }
        self.expect(Tok::RParen, "')'")?;
      }
      self.expect(Tok::Semi, "';'")?;
      Ok((name, ports))
    })();
    let (name, ports) = match header {
      Ok(header) => header,
      Err(Failed) => {
        self.skip_past(&["endmodule"]);
        self.eat_keyword("endmodule");
        return None;
      }
    };
    while !self.at_keyword("endmodule") && !self.at(&Tok::Eof) {
      if self.at_keyword("module") {
        break;
      }
      match self.item() {
        Ok(mut parsed) => items.append(&mut parsed),
        Err(Failed) => self.skip_past(&ITEM_KEYWORDS),
      }
    }
    let end = self.previous_span();
    if self.expect_keyword("endmodule").is_err() {
      return Some(Module {
        name,
        attrs,
        ports,
        items,
        span: start.to(end),
      });
    }
    Some(Module {
      name,
      attrs,
      ports,
      items,
      span: start.to(self.previous_span()),
    })
  }

  fn item(&mut self) -> Parsed<Vec<Item>> {
    let attrs = self.attributes()?;
    let keyword = match self.peek().clone() {
      Tok::Ident(name) => name,
      other => {
        let span = self.span();
        return self.fail(
          format!("Expected a declaration, found {}", describe(&other)),
          span,
        );
      }
    };
    if let Some(direction) = direction_of(self.peek()) {
      self.bump();
      let (reg, discipline, range) = self.port_kind()?;
      let mut names = vec![self.port_name(reg)?];
      while self.eat(&Tok::Comma) {
        names.push(self.port_name(reg)?);
      }
      self.expect(Tok::Semi, "';'")?;
      return Ok(port_items(direction, reg, discipline, range, names));
    }
    match keyword.as_str() {
      "wire" | "reg" => {
        self.bump();
        let kind = if keyword == "reg" {
          SignalKind::Reg
        } else {
          SignalKind::Wire
        };
        let range = self.bit_range()?;
        let mut names = Vec::new();
        loop {
          let name = self.ident("a signal name")?;
          let init = if self.eat(&Tok::Assign) {
            Some(self.expr()?)
          } else {
            None
          };
          names.push((name, init));
          if !self.eat(&Tok::Comma) {
            break;
          }
        }
        self.expect(Tok::Semi, "';'")?;
        Ok(vec![Item::Signals { kind, range, names }])
      }
      "assign" => {
        self.bump();
        let delay = self.delay()?;
        let mut items = Vec::new();
        loop {
          let target = self.lvalue()?;
          self.expect(Tok::Assign, "'='")?;
          let value = self.expr()?;
          items.push(Item::Assign {
            delay: delay.clone(),
            target,
            value,
          });
          if !self.eat(&Tok::Comma) {
            break;
          }
        }
        self.expect(Tok::Semi, "';'")?;
        Ok(items)
      }
      "always" => {
        self.bump();
        Ok(vec![Item::Always(self.stmt()?)])
      }
      "initial" => {
        self.bump();
        Ok(vec![Item::Initial(self.stmt()?)])
      }
      "parameter" => {
        self.bump();
        self.params(attrs)
      }
      "real" | "integer" => {
        self.bump();
        let kind = if keyword == "real" {
          ValueKind::Real
        } else {
          ValueKind::Integer
        };
        let mut vars = Vec::new();
        loop {
          let name = self.ident("a variable name")?;
          let init = if self.eat(&Tok::Assign) {
            Some(self.expr()?)
          } else {
            None
          };
          vars.push((name, init));
          if !self.eat(&Tok::Comma) {
            break;
          }
        }
        self.expect(Tok::Semi, "';'")?;
        Ok(vec![Item::Vars { kind, vars }])
      }
      "analog" => {
        self.bump();
        Ok(vec![Item::Analog(self.stmt()?)])
      }
      _ if matches!(self.peek_at(1), Tok::Hash)
        || (matches!(self.peek_at(1), Tok::Ident(_)) && matches!(self.peek_at(2), Tok::LParen)) =>
      {
        Ok(vec![Item::Instance(self.instance()?)])
      }
      _ => {
        let discipline = self.ident("a discipline")?;
        let names = self.ident_list("a net name")?;
        self.expect(Tok::Semi, "';'")?;
        Ok(vec![Item::Nets { discipline, names }])
      }
    }
  }

  fn ansi_ports(&mut self, ports: &mut Vec<Ident>, items: &mut Vec<Item>) -> Parsed<()> {
    loop {
      let Some(direction) = direction_of(self.peek()) else {
        let found = describe(self.peek());
        let span = self.span();
        return self.fail(format!("Expected a port direction, found {found}"), span);
      };
      self.bump();
      let (reg, discipline, range) = self.port_kind()?;
      let mut names = vec![self.port_name(reg)?];
      while self.at(&Tok::Comma) && direction_of(self.peek_at(1)).is_none() {
        self.bump();
        names.push(self.port_name(reg)?);
      }
      ports.extend(names.iter().map(|(name, _)| name.clone()));
      items.extend(port_items(direction, reg, discipline, range, names));
      if !self.eat(&Tok::Comma) {
        return Ok(());
      }
    }
  }

  fn port_name(&mut self, reg: bool) -> Parsed<(Ident, Option<Expr>)> {
    let name = self.ident("a port name")?;
    let init = if reg && self.eat(&Tok::Assign) { Some(self.expr()?) } else { None };
    Ok((name, init))
  }

  fn port_kind(&mut self) -> Parsed<(bool, Option<Ident>, Option<BitRange>)> {
    let mut reg = false;
    let mut discipline = None;
    if self.eat_keyword("reg") {
      reg = true;
    } else if self.eat_keyword("wire") {
    } else if matches!(self.peek(), Tok::Ident(_)) && matches!(self.peek_at(1), Tok::Ident(_)) {
      discipline = Some(self.ident("a discipline")?);
    }
    Ok((reg, discipline, self.bit_range()?))
  }

  fn bit_range(&mut self) -> Parsed<Option<BitRange>> {
    if !self.eat(&Tok::LBracket) {
      return Ok(None);
    }
    let msb = self.expr()?;
    self.expect(Tok::Colon, "':'")?;
    let lsb = self.expr()?;
    self.expect(Tok::RBracket, "']'")?;
    Ok(Some(BitRange { msb, lsb }))
  }

  fn delay(&mut self) -> Parsed<Option<Expr>> {
    if self.eat(&Tok::Hash) {
      Ok(Some(self.primary()?))
    } else {
      Ok(None)
    }
  }

  fn lvalue(&mut self) -> Parsed<LValue> {
    if self.at(&Tok::LBrace) {
      let start = self.bump().span;
      let mut parts = vec![self.lvalue()?];
      while self.eat(&Tok::Comma) {
        parts.push(self.lvalue()?);
      }
      let end = self.expect(Tok::RBrace, "'}'")?;
      return Ok(LValue::Concat(parts, start.to(end)));
    }
    let name = self.ident("a variable")?;
    if !self.eat(&Tok::LBracket) {
      return Ok(LValue::Name(name));
    }
    let first = self.expr()?;
    let target = if self.eat(&Tok::Colon) {
      LValue::Slice(name, first, self.expr()?)
    } else {
      LValue::Index(name, first)
    };
    self.expect(Tok::RBracket, "']'")?;
    Ok(target)
  }

  fn assignment(&mut self) -> Parsed<Stmt> {
    let target = self.lvalue()?;
    let nonblocking = if self.eat(&Tok::Le) {
      true
    } else {
      self.expect(Tok::Assign, "'='")?;
      false
    };
    let delay = self.delay()?;
    let value = self.expr()?;
    Ok(match target {
      LValue::Name(target) if !nonblocking && delay.is_none() => Stmt::Assign { target, value },
      target => Stmt::Drive {
        target,
        nonblocking,
        delay,
        value,
      },
    })
  }

  fn event(&mut self) -> Parsed<EventExpr> {
    let edge = if self.eat_keyword("posedge") {
      Edge::Pos
    } else if self.eat_keyword("negedge") {
      Edge::Neg
    } else {
      Edge::Any
    };
    Ok(EventExpr {
      edge,
      signal: self.expr()?,
    })
  }

  fn wait(&mut self) -> Parsed<Stmt> {
    let start = self.bump().span;
    let events = if self.eat(&Tok::Star) {
      None
    } else if self.eat(&Tok::AttrOpen) {
      self.expect(Tok::RParen, "')'")?;
      None
    } else {
      self.expect(Tok::LParen, "'('")?;
      if self.eat(&Tok::Star) {
        self.expect(Tok::RParen, "')'")?;
        None
      } else {
        let mut events = vec![self.event()?];
        while self.eat(&Tok::Comma) || self.eat_keyword("or") {
          events.push(self.event()?);
        }
        self.expect(Tok::RParen, "')'")?;
        Some(events)
      }
    };
    let span = start.to(self.previous_span());
    let body = Box::new(self.stmt()?);
    Ok(Stmt::Wait { events, body, span })
  }

  fn instance(&mut self) -> Parsed<Instance> {
    let module = self.ident("a module name")?;
    let mut params = Vec::new();
    if self.eat(&Tok::Hash) {
      self.expect(Tok::LParen, "'('")?;
      if !self.eat(&Tok::RParen) {
        loop {
          self.expect(Tok::Dot, "'.'")?;
          let name = self.ident("a parameter name")?;
          self.expect(Tok::LParen, "'('")?;
          let value = self.expr()?;
          self.expect(Tok::RParen, "')'")?;
          params.push((name, value));
          if !self.eat(&Tok::Comma) {
            break;
          }
        }
        self.expect(Tok::RParen, "')'")?;
      }
    }
    let name = self.ident("an instance name")?;
    self.expect(Tok::LParen, "'('")?;
    let mut ports = Vec::new();
    if !self.eat(&Tok::RParen) {
      loop {
        if self.eat(&Tok::Dot) {
          let port = self.ident("a port name")?;
          self.expect(Tok::LParen, "'('")?;
          let net = self.ident("a net name")?;
          self.expect(Tok::RParen, "')'")?;
          ports.push((Some(port), net));
        } else {
          ports.push((None, self.ident("a net name")?));
        }
        if !self.eat(&Tok::Comma) {
          break;
        }
      }
      self.expect(Tok::RParen, "')'")?;
    }
    self.expect(Tok::Semi, "';'")?;
    Ok(Instance { module, params, name, ports })
  }

  fn params(&mut self, attrs: Vec<Attr>) -> Parsed<Vec<Item>> {
    let kind = if self.eat_keyword("integer") {
      ValueKind::Integer
    } else {
      self.eat_keyword("real");
      ValueKind::Real
    };
    let mut items = Vec::new();
    loop {
      let name = self.ident("a parameter name")?;
      if self.eat(&Tok::LBracket) {
        if !self.eat(&Tok::RBracket) {
          self.expr()?;
          self.expect(Tok::Colon, "':'")?;
          self.expr()?;
          self.expect(Tok::RBracket, "']'")?;
        }
        self.expect(Tok::Assign, "'='")?;
        if !self.eat(&Tok::ListOpen) {
          self.expect(Tok::LBrace, "'{'")?;
        }
        let mut values = Vec::new();
        if !self.eat(&Tok::RBrace) {
          loop {
            values.push(self.expr()?);
            if !self.eat(&Tok::Comma) {
              break;
            }
          }
          self.expect(Tok::RBrace, "'}'")?;
        }
        items.push(Item::Table(TableDecl {
          attrs: attrs.clone(),
          name,
          values,
        }));
        if !self.eat(&Tok::Comma) {
          break;
        }
        continue;
      }
      self.expect(Tok::Assign, "'='")?;
      let default = self.expr()?;
      let mut ranges = Vec::new();
      loop {
        if self.eat_keyword("from") {
          let low_inclusive = if self.eat(&Tok::LBracket) {
            true
          } else {
            self.expect(Tok::LParen, "'(' or '['")?;
            false
          };
          let low = self.expr()?;
          self.expect(Tok::Colon, "':'")?;
          let high = self.expr()?;
          let high_inclusive = if self.eat(&Tok::RBracket) {
            true
          } else {
            self.expect(Tok::RParen, "')' or ']'")?;
            false
          };
          ranges.push(RangeSpec::From {
            low,
            low_inclusive,
            high,
            high_inclusive,
          });
        } else if self.eat_keyword("exclude") {
          ranges.push(RangeSpec::Exclude(self.expr()?));
        } else {
          break;
        }
      }
      items.push(Item::Param(ParamDecl {
        attrs: attrs.clone(),
        kind,
        name,
        default,
        ranges,
      }));
      if !self.eat(&Tok::Comma) {
        break;
      }
    }
    self.expect(Tok::Semi, "';'")?;
    Ok(items)
  }

  fn stmt(&mut self) -> Parsed<Stmt> {
    match self.peek().clone() {
      Tok::Semi => {
        self.bump();
        Ok(Stmt::Empty)
      }
      Tok::Ident(keyword) if keyword == "begin" => {
        self.bump();
        if self.eat(&Tok::Colon) {
          self.ident("a block name")?;
        }
        let mut body = Vec::new();
        while !self.at_keyword("end") {
          if self.at(&Tok::Eof) || self.at_keyword("endmodule") {
            let span = self.span();
            return self.fail("Expected 'end'", span);
          }
          match self.stmt() {
            Ok(stmt) => body.push(stmt),
            Err(Failed) => self.skip_past(&["end", "endmodule"]),
          }
        }
        self.bump();
        Ok(Stmt::Block(body))
      }
      Tok::Ident(keyword) if keyword == "if" => {
        self.bump();
        self.expect(Tok::LParen, "'('")?;
        let condition = self.expr()?;
        self.expect(Tok::RParen, "')'")?;
        let then = Box::new(self.stmt()?);
        let otherwise = if self.eat_keyword("else") {
          Some(Box::new(self.stmt()?))
        } else {
          None
        };
        Ok(Stmt::If {
          condition,
          then,
          otherwise,
        })
      }
      Tok::Ident(keyword) if keyword == "case" => self.case(),
      Tok::Ident(keyword) if keyword == "for" => {
        self.bump();
        self.expect(Tok::LParen, "'('")?;
        let init = Box::new(self.assignment()?);
        self.expect(Tok::Semi, "';'")?;
        let condition = self.expr()?;
        self.expect(Tok::Semi, "';'")?;
        let step = Box::new(self.assignment()?);
        self.expect(Tok::RParen, "')'")?;
        let body = Box::new(self.stmt()?);
        Ok(Stmt::For {
          init,
          condition,
          step,
          body,
        })
      }
      Tok::Ident(keyword) if keyword == "forever" => {
        self.bump();
        Ok(Stmt::Forever(Box::new(self.stmt()?)))
      }
      Tok::Ident(keyword) if matches!(keyword.as_str(), "while" | "repeat") => {
        let span = self.span();
        self.fail(format!("'{keyword}' loops are not supported yet"), span)
      }
      Tok::Ident(_) if self.peek_at(1) == &Tok::LParen => {
        let nature = self.ident("a name")?;
        self.bump();
        let a = self.ident("a node name")?;
        let b = if self.eat(&Tok::Comma) {
          Some(self.ident("a node name")?)
        } else {
          None
        };
        let close = self.expect(Tok::RParen, "')'")?;
        let access = Access {
          span: nature.span.to(close),
          nature,
          a,
          b,
        };
        self.expect(Tok::Contribute, "'<+'")?;
        let value = self.expr()?;
        self.expect(Tok::Semi, "';'")?;
        Ok(Stmt::Contribute { access, value })
      }
      Tok::Ident(_) | Tok::LBrace => {
        let stmt = self.assignment()?;
        self.expect(Tok::Semi, "';'")?;
        Ok(stmt)
      }
      Tok::Hash => {
        self.bump();
        let delay = self.primary()?;
        let body = Box::new(self.stmt()?);
        Ok(Stmt::Delay { delay, body })
      }
      Tok::System(name) => {
        let span = self.bump().span;
        let args = if self.at(&Tok::LParen) {
          self.args()?
        } else {
          Vec::new()
        };
        self.expect(Tok::Semi, "';'")?;
        Ok(Stmt::Task {
          name: Ident { name, span },
          args,
        })
      }
      Tok::At => self.wait(),
      other => {
        let span = self.span();
        self.fail(
          format!("Expected a statement, found {}", describe(&other)),
          span,
        )
      }
    }
  }

  fn case(&mut self) -> Parsed<Stmt> {
    self.bump();
    self.expect(Tok::LParen, "'('")?;
    let subject = self.expr()?;
    self.expect(Tok::RParen, "')'")?;
    let mut arms = Vec::new();
    while !self.eat_keyword("endcase") {
      if self.at(&Tok::Eof) || self.at_keyword("endmodule") {
        let span = self.span();
        return self.fail("Expected 'endcase'", span);
      }
      let labels = if self.eat_keyword("default") {
        Vec::new()
      } else {
        let mut labels = vec![self.expr()?];
        while self.eat(&Tok::Comma) {
          labels.push(self.expr()?);
        }
        labels
      };
      self.eat(&Tok::Colon);
      arms.push(CaseArm {
        labels,
        body: self.stmt()?,
      });
    }
    Ok(Stmt::Case { subject, arms })
  }

  fn args(&mut self) -> Parsed<Vec<Expr>> {
    self.expect(Tok::LParen, "'('")?;
    let mut args = Vec::new();
    if !self.at(&Tok::RParen) {
      args.push(self.expr()?);
      while self.eat(&Tok::Comma) {
        args.push(self.expr()?);
      }
    }
    self.expect(Tok::RParen, "')'")?;
    Ok(args)
  }

  pub fn expr(&mut self) -> Parsed<Expr> {
    let condition = self.binary(1)?;
    if !self.eat(&Tok::Question) {
      return Ok(condition);
    }
    let yes = self.expr()?;
    self.expect(Tok::Colon, "':'")?;
    let no = self.expr()?;
    let span = condition.span.to(no.span);
    Ok(Expr {
      kind: ExprKind::Ternary(Box::new(condition), Box::new(yes), Box::new(no)),
      span,
    })
  }

  fn binary(&mut self, min_level: u8) -> Parsed<Expr> {
    let mut left = self.unary()?;
    while let Some((op, level)) = binary_op(self.peek()) {
      if level < min_level {
        break;
      }
      self.bump();
      let next = if op == BinaryOp::Pow {
        level
      } else {
        level + 1
      };
      let right = self.binary(next)?;
      let span = left.span.to(right.span);
      left = Expr {
        kind: ExprKind::Binary(op, Box::new(left), Box::new(right)),
        span,
      };
    }
    Ok(left)
  }

  fn unary(&mut self) -> Parsed<Expr> {
    let op = match self.peek() {
      Tok::Plus => UnaryOp::Plus,
      Tok::Minus => UnaryOp::Neg,
      Tok::Bang => UnaryOp::Not,
      Tok::Tilde => UnaryOp::BitNot,
      Tok::Amp => UnaryOp::ReduceAnd,
      Tok::Pipe => UnaryOp::ReduceOr,
      Tok::Caret => UnaryOp::ReduceXor,
      Tok::Nand => UnaryOp::ReduceNand,
      Tok::Nor => UnaryOp::ReduceNor,
      Tok::Xnor => UnaryOp::ReduceXnor,
      _ => return self.primary(),
    };
    let start = self.bump().span;
    let operand = self.unary()?;
    let span = start.to(operand.span);
    Ok(Expr {
      kind: ExprKind::Unary(op, Box::new(operand)),
      span,
    })
  }

  fn primary(&mut self) -> Parsed<Expr> {
    let token = self.bump();
    let kind = match token.tok {
      Tok::Number { value, .. } => ExprKind::Number(value),
      Tok::Bits { value, sized } => ExprKind::Bits { value, sized },
      Tok::Str(text) => ExprKind::Str(text),
      Tok::Directive(name) => ExprKind::Macro(name),
      Tok::System(name) => {
        let args = if self.at(&Tok::LParen) {
          self.args()?
        } else {
          Vec::new()
        };
        ExprKind::System { name, args }
      }
      Tok::Ident(name) if self.at(&Tok::LParen) => {
        let args = self.args()?;
        ExprKind::Call {
          name: Ident {
            name,
            span: token.span,
          },
          args,
        }
      }
      Tok::Ident(name) if self.at(&Tok::LBracket) => {
        self.bump();
        let name = Ident {
          name,
          span: token.span,
        };
        let first = Box::new(self.expr()?);
        let kind = if self.eat(&Tok::Colon) {
          ExprKind::Slice(name, first, Box::new(self.expr()?))
        } else {
          ExprKind::Index(name, first)
        };
        self.expect(Tok::RBracket, "']'")?;
        kind
      }
      Tok::Ident(name) => ExprKind::Name(name),
      Tok::LBrace => {
        let first = self.expr()?;
        if self.eat(&Tok::LBrace) {
          let mut parts = vec![self.expr()?];
          while self.eat(&Tok::Comma) {
            parts.push(self.expr()?);
          }
          self.expect(Tok::RBrace, "'}'")?;
          self.expect(Tok::RBrace, "'}'")?;
          ExprKind::Repeat(Box::new(first), parts)
        } else {
          let mut parts = vec![first];
          while self.eat(&Tok::Comma) {
            parts.push(self.expr()?);
          }
          self.expect(Tok::RBrace, "'}'")?;
          ExprKind::Concat(parts)
        }
      }
      Tok::LParen => {
        let inner = self.expr()?;
        self.expect(Tok::RParen, "')'")?;
        return Ok(Expr {
          kind: inner.kind,
          span: token.span.to(self.previous_span()),
        });
      }
      other => {
        return self.fail(
          format!("Expected an expression, found {}", describe(&other)),
          token.span,
        );
      }
    };
    Ok(Expr {
      kind,
      span: token.span.to(self.previous_span()),
    })
  }
}
