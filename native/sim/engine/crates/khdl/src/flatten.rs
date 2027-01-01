use std::collections::HashMap;

use crate::ast::*;
use crate::diagnostic::Diagnostics;

pub type Modules<'m> = HashMap<&'m str, &'m Module>;

pub fn has_instances(module: &Module) -> bool {
  module.items.iter().any(|item| matches!(item, Item::Instance(_)))
}

pub fn is_digital(module: &Module) -> bool {
  module.items.iter().any(|item| {
    matches!(
      item,
      Item::Signals { .. } | Item::Assign { .. } | Item::Always(_) | Item::Initial(_) | Item::Ports { reg: true, .. } | Item::Ports { range: Some(_), .. }
    )
  })
}

pub fn flatten(module: &Module, modules: &Modules, diagnostics: &mut Diagnostics) -> Module {
  flatten_in(module, modules, diagnostics, &mut vec![module.name.name.clone()])
}

fn flatten_in(module: &Module, modules: &Modules, diagnostics: &mut Diagnostics, stack: &mut Vec<String>) -> Module {
  let mut items = Vec::new();
  for item in &module.items {
    match item {
      Item::Instance(instance) => items.extend(expand(instance, modules, diagnostics, stack)),
      other => items.push(other.clone()),
    }
  }
  Module { items, ..module.clone() }
}

fn expand(instance: &Instance, modules: &Modules, diagnostics: &mut Diagnostics, stack: &mut Vec<String>) -> Vec<Item> {
  let name = &instance.module.name;
  let Some(child) = modules.get(name.as_str()) else {
    diagnostics.error(format!("Module '{name}' is not in the library"), instance.module.span);
    return Vec::new();
  };
  if stack.contains(name) {
    diagnostics.error(format!("Module '{name}' contains itself"), instance.module.span);
    return Vec::new();
  }
  if is_digital(child) {
    diagnostics.error(format!("Digital module '{name}' cannot be an instance yet"), instance.module.span);
    return Vec::new();
  }
  stack.push(name.clone());
  let child = flatten_in(child, modules, diagnostics, stack);
  stack.pop();

  let prefix = format!("{}.", instance.name.name);
  let local = |name: &str| format!("{prefix}{name}");
  let mut renames: HashMap<String, String> = HashMap::new();

  if instance.ports.len() != child.ports.len() {
    diagnostics.error(
      format!("'{}' has {} ports, {} given", name, child.ports.len(), instance.ports.len()),
      instance.name.span,
    );
    return Vec::new();
  }
  for (index, (port, net)) in instance.ports.iter().enumerate() {
    let target = match port {
      Some(port) if child.ports.iter().any(|known| known.name == port.name) => port.name.clone(),
      Some(port) => {
        diagnostics.error(format!("'{}' has no port '{}'", name, port.name), port.span);
        continue;
      }
      None => child.ports[index].name.clone(),
    };
    renames.insert(target, net.name.clone());
  }

  for item in &child.items {
    match item {
      Item::Nets { names, .. } => {
        for net in names {
          renames.entry(net.name.clone()).or_insert_with(|| local(&net.name));
        }
      }
      Item::Param(decl) => {
        renames.insert(decl.name.name.clone(), local(&decl.name.name));
      }
      Item::Vars { vars, .. } => {
        for (var, _) in vars {
          renames.insert(var.name.clone(), local(&var.name));
        }
      }
      Item::Table(decl) => diagnostics.error(
        format!("'{}' uses a table param, which instances do not support", name),
        decl.name.span,
      ),
      _ => {}
    }
  }

  for (param, _) in &instance.params {
    let known = child
      .items
      .iter()
      .any(|item| matches!(item, Item::Param(decl) if decl.name.name == param.name));
    if !known {
      diagnostics.error(format!("'{}' has no parameter '{}'", name, param.name), param.span);
    }
  }

  let renamer = Renamer { renames: &renames, prefix: &prefix };
  let mut items = Vec::new();
  for item in &child.items {
    match item {
      Item::Nets { discipline, names } => {
        let names: Vec<Ident> = names
          .iter()
          .filter(|net| !child.ports.iter().any(|port| port.name == net.name))
          .map(|net| renamer.ident(net))
          .collect();
        if !names.is_empty() {
          items.push(Item::Nets { discipline: discipline.clone(), names });
        }
      }
      Item::Param(decl) => {
        let value = match instance.params.iter().find(|(param, _)| param.name == decl.name.name) {
          Some((_, value)) => value.clone(),
          None => renamer.expr(&decl.default),
        };
        items.push(Item::Vars {
          kind: decl.kind,
          vars: vec![(renamer.ident(&decl.name), Some(value))],
        });
      }
      Item::Vars { kind, vars } => items.push(Item::Vars {
        kind: *kind,
        vars: vars
          .iter()
          .map(|(var, init)| (renamer.ident(var), init.as_ref().map(|init| renamer.expr(init))))
          .collect(),
      }),
      Item::Analog(stmt) => items.push(Item::Analog(renamer.stmt(stmt))),
      _ => {}
    }
  }
  items
}

struct Renamer<'r> {
  renames: &'r HashMap<String, String>,
  prefix: &'r str,
}

impl Renamer<'_> {
  fn name(&self, name: &str) -> String {
    self.renames.get(name).cloned().unwrap_or_else(|| name.to_string())
  }

  fn ident(&self, ident: &Ident) -> Ident {
    Ident { name: self.name(&ident.name), span: ident.span }
  }

  fn exprs(&self, exprs: &[Expr]) -> Vec<Expr> {
    exprs.iter().map(|expr| self.expr(expr)).collect()
  }

  fn expr(&self, expr: &Expr) -> Expr {
    let kind = match &expr.kind {
      ExprKind::Name(name) => ExprKind::Name(self.name(name)),
      ExprKind::System { name, args } => ExprKind::System { name: name.clone(), args: self.exprs(args) },
      ExprKind::Call { name, args } => ExprKind::Call { name: name.clone(), args: self.exprs(args) },
      ExprKind::Unary(op, value) => ExprKind::Unary(*op, Box::new(self.expr(value))),
      ExprKind::Binary(op, left, right) => ExprKind::Binary(*op, Box::new(self.expr(left)), Box::new(self.expr(right))),
      ExprKind::Ternary(condition, then, otherwise) => ExprKind::Ternary(
        Box::new(self.expr(condition)),
        Box::new(self.expr(then)),
        Box::new(self.expr(otherwise)),
      ),
      other => other.clone(),
    };
    Expr { kind, span: expr.span }
  }

  fn stmt(&self, stmt: &Stmt) -> Stmt {
    match stmt {
      Stmt::Block(stmts) => Stmt::Block(stmts.iter().map(|stmt| self.stmt(stmt)).collect()),
      Stmt::Assign { target, value } => Stmt::Assign { target: self.ident(target), value: self.expr(value) },
      Stmt::Contribute { access, value } => Stmt::Contribute {
        access: Access {
          nature: access.nature.clone(),
          a: self.ident(&access.a),
          b: access.b.as_ref().map(|b| self.ident(b)),
          span: access.span,
        },
        value: self.expr(value),
      },
      Stmt::If { condition, then, otherwise } => Stmt::If {
        condition: self.expr(condition),
        then: Box::new(self.stmt(then)),
        otherwise: otherwise.as_ref().map(|otherwise| Box::new(self.stmt(otherwise))),
      },
      Stmt::Case { subject, arms } => Stmt::Case {
        subject: self.expr(subject),
        arms: arms
          .iter()
          .map(|arm| CaseArm { labels: self.exprs(&arm.labels), body: self.stmt(&arm.body) })
          .collect(),
      },
      Stmt::Task { name, args } => {
        let mut args = self.exprs(args);
        if name.name == "kit_out"
          && let Some(Expr { kind: ExprKind::Str(text), .. }) = args.first_mut()
        {
          *text = format!("{}{text}", self.prefix);
        }
        Stmt::Task { name: name.clone(), args }
      }
      other => other.clone(),
    }
  }
}
