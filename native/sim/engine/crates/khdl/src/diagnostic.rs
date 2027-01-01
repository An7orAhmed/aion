use serde::Serialize;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Span {
  pub start: usize,
  pub end: usize,
}

impl Span {
  pub fn new(start: usize, end: usize) -> Self {
    Self { start, end }
  }

  pub fn to(self, other: Span) -> Span {
    Span::new(self.start, other.end.max(self.end))
  }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Diagnostic {
  pub message: String,
  pub line: usize,
  pub column: usize,
  pub length: usize,
}

#[derive(Clone, Debug, Default)]
pub struct Diagnostics {
  pending: Vec<(String, Span)>,
}

impl Diagnostics {
  pub fn error(&mut self, message: impl Into<String>, span: Span) {
    self.pending.push((message.into(), span));
  }

  pub fn is_empty(&self) -> bool {
    self.pending.is_empty()
  }

  pub fn len(&self) -> usize {
    self.pending.len()
  }

  pub fn resolve(self, source: &str) -> Vec<Diagnostic> {
    let mut list: Vec<Diagnostic> = self
      .pending
      .into_iter()
      .map(|(message, span)| {
        let start = span.start.min(source.len());
        let before = &source[..start];
        let line = before.matches('\n').count() + 1;
        let column = before
          .rsplit('\n')
          .next()
          .map_or(0, |text| text.chars().count())
          + 1;
        Diagnostic {
          message,
          line,
          column,
          length: span.end.saturating_sub(span.start).max(1),
        }
      })
      .collect();
    list.dedup_by(|a, b| a.line == b.line && a.column == b.column);
    list
  }
}
