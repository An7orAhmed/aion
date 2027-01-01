use std::collections::{BTreeMap, VecDeque};
use std::rc::Rc;

use khdl::ast::{Direction, Edge};
use khdl::digital::{BOp, DExpr, Design, Instr, Storage, Target, Trigger, UOp};
use khdl::logic::{Bit, Logic};
use khdl::vm::Inputs;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

const STEP_BUDGET: usize = 100_000;
const SLOT_BUDGET: usize = 100_000;

#[derive(Clone, Debug, PartialEq)]
struct Write {
  signal: usize,
  offset: u32,
  value: Logic,
}

#[derive(Clone, Debug)]
enum Work {
  Resume(usize),
  Eval(usize),
  Writes(Vec<Write>),
  Drive(usize, u64, Vec<(usize, Logic)>),
  External(usize, Bit),
}

#[derive(Clone, Debug, Default)]
struct ProcessState {
  pc: usize,
  waiting: Option<Vec<Trigger>>,
  done: bool,
}

pub struct Instance {
  design: Rc<Design>,
  params: Vec<f64>,
  delays: Vec<f64>,
  values: Vec<Logic>,
  drivers: Vec<Vec<(usize, Logic)>>,
  net_drivers: Vec<Vec<usize>>,
  readers: Vec<Vec<usize>>,
  external: Vec<Bit>,
  generations: Vec<u64>,
  processes: Vec<ProcessState>,
  queue: BTreeMap<u64, Vec<Work>>,
  active: VecDeque<Work>,
  nonblocking: Vec<Write>,
  pending_eval: Vec<bool>,
  reported: Vec<Bit>,
  now: f64,
  stalled: bool,
}

fn key(time: f64) -> u64 {
  if time <= 0.0 { 0 } else { time.to_bits() }
}

fn invert(bit: Bit) -> Bit {
  match bit {
    Bit::Zero => Bit::One,
    Bit::One => Bit::Zero,
    _ => Bit::X,
  }
}

fn merge(yes: &Logic, no: &Logic) -> Logic {
  let mut result = *yes;
  for index in 0..yes.width {
    let (a, b) = (yes.get(index), no.get(index));
    result = result.with(index, if a == b && a.is_known() { a } else { Bit::X });
  }
  result
}

fn edge_fired(edge: Edge, before: Bit, after: Bit) -> bool {
  match edge {
    Edge::Any => before != after,
    Edge::Pos => matches!((before, after), (Bit::Zero, Bit::One | Bit::X | Bit::Z) | (Bit::X | Bit::Z, Bit::One)),
    Edge::Neg => matches!((before, after), (Bit::One, Bit::Zero | Bit::X | Bit::Z) | (Bit::X | Bit::Z, Bit::Zero)),
  }
}

impl Instance {
  pub fn new(design: Rc<Design>, params: &[f64]) -> Instance {
    let mut registers = Vec::new();
    design.delay_program.run(&Inputs::new(&[], params), &mut registers);
    let delays = design
      .delays
      .iter()
      .map(|&reg| registers[reg as usize])
      .map(|delay| if delay.is_finite() { delay.max(0.0) } else { 0.0 })
      .collect();

    let count = design.signals.len();
    let mut net_drivers = vec![Vec::new(); count];
    let mut readers = vec![Vec::new(); count];
    for (index, assign) in design.assigns.iter().enumerate() {
      let mut written = Vec::new();
      collect_targets(&assign.target, &mut written);
      for signal in written {
        if !net_drivers[signal].contains(&index) {
          net_drivers[signal].push(index);
        }
      }
      for &signal in &assign.reads {
        readers[signal].push(index);
      }
    }

    let mut instance = Instance {
      params: params.to_vec(),
      delays,
      values: design.signals.iter().map(|signal| Logic::x(signal.width)).collect(),
      drivers: vec![Vec::new(); design.assigns.len()],
      net_drivers,
      readers,
      external: vec![Bit::Z; design.pins.len()],
      generations: vec![0; design.assigns.len()],
      processes: vec![ProcessState::default(); design.processes.len()],
      queue: BTreeMap::new(),
      active: VecDeque::new(),
      nonblocking: Vec::new(),
      pending_eval: vec![false; design.assigns.len()],
      reported: Vec::new(),
      now: 0.0,
      stalled: false,
      design,
    };
    let design = Rc::clone(&instance.design);
    for (index, assign) in design.assigns.iter().enumerate() {
      if assign.delay.is_some() {
        let width = assign.target.width(&design.signals);
        instance.drivers[index] = instance.driver_values(&assign.target, Logic::x(width));
      }
    }
    for index in 0..count {
      let signal = &instance.design.signals[index];
      instance.values[index] = match (signal.storage, &signal.init) {
        (Storage::Variable, Some(init)) => instance.eval(init).resize(signal.width),
        (Storage::Variable, None) => Logic::x(signal.width),
        (Storage::Net, _) => instance.net_value(index),
      };
    }
    instance.reported = (0..instance.design.pins.len()).map(|pin| instance.pin_value(pin)).collect();
    let mut start: Vec<Work> = (0..instance.design.assigns.len()).map(Work::Eval).collect();
    start.extend((0..instance.design.processes.len()).map(Work::Resume));
    instance.queue.insert(0, start);
    instance
  }

  pub fn design(&self) -> &Design {
    &self.design
  }

  pub fn now(&self) -> f64 {
    self.now
  }

  pub fn stalled(&self) -> bool {
    self.stalled
  }

  pub fn value(&self, signal: usize) -> Logic {
    self.values[signal]
  }

  pub fn next_time(&self) -> Option<f64> {
    self.queue.keys().next().map(|&bits| f64::from_bits(bits))
  }

  pub fn set_input(&mut self, pin: usize, bit: Bit, time: f64) {
    let time = time.max(self.now);
    self.schedule(time, Work::External(pin, bit));
  }

  pub fn pin_value(&self, pin: usize) -> Bit {
    let info = &self.design.pins[pin];
    let signal = &self.design.signals[info.signal];
    match (info.direction, signal.storage) {
      (Direction::Input, _) => self.values[info.signal].get(info.bit),
      (_, Storage::Variable) => self.values[info.signal].get(info.bit),
      (_, Storage::Net) => self.internal_value(info.signal).get(info.bit),
    }
  }

  pub fn run_until(&mut self, time: f64) -> Vec<(usize, f64, Bit)> {
    let mut changes = Vec::new();
    while let Some((&bits, _)) = self.queue.first_key_value() {
      let at = f64::from_bits(bits);
      if at > time {
        break;
      }
      self.now = at;
      self.run_slot(bits);
      for pin in 0..self.design.pins.len() {
        if self.design.pins[pin].direction == Direction::Input {
          continue;
        }
        let bit = self.pin_value(pin);
        if bit != self.reported[pin] {
          self.reported[pin] = bit;
          changes.push((pin, at, bit));
        }
      }
    }
    if time > self.now {
      self.now = time;
    }
    changes
  }

  fn schedule(&mut self, time: f64, work: Work) {
    self.queue.entry(key(time)).or_default().push(work);
  }

  fn run_slot(&mut self, bits: u64) {
    let mut work_done = 0;
    loop {
      if let Some(events) = self.queue.remove(&bits) {
        self.active.extend(events);
      }
      if self.active.is_empty() {
        if self.nonblocking.is_empty() {
          break;
        }
        let writes = std::mem::take(&mut self.nonblocking);
        self.active.push_back(Work::Writes(writes));
      }
      while let Some(work) = self.active.pop_front() {
        work_done += 1;
        if work_done > SLOT_BUDGET {
          self.stalled = true;
          self.active.clear();
          self.nonblocking.clear();
          self.queue.remove(&bits);
          return;
        }
        self.perform(work);
      }
    }
  }

  fn perform(&mut self, work: Work) {
    match work {
      Work::Resume(process) if !self.processes[process].done => self.execute(process),
      Work::Resume(_) => {}
      Work::Eval(assign) => {
        self.pending_eval[assign] = false;
        self.evaluate_assign(assign);
      }
      Work::Writes(writes) => writes.into_iter().for_each(|write| self.apply(write)),
      Work::Drive(assign, generation, values) => {
        if self.generations[assign] == generation {
          self.set_drivers(assign, values);
        }
      }
      Work::External(pin, bit) => {
        if self.external[pin] != bit {
          self.external[pin] = bit;
          let signal = self.design.pins[pin].signal;
          if self.design.signals[signal].storage == Storage::Variable {
            let offset = self.design.pins[pin].bit;
            self.apply(Write { signal, offset, value: Logic::bit(bit) });
          } else {
            self.refresh_net(signal);
          }
        }
      }
    }
  }

  fn evaluate_assign(&mut self, index: usize) {
    let design = Rc::clone(&self.design);
    let assign = &design.assigns[index];
    let value = self.eval(&assign.value);
    let values = self.driver_values(&assign.target, value);
    match assign.delay {
      None => self.set_drivers(index, values),
      Some(slot) => {
        self.generations[index] += 1;
        let generation = self.generations[index];
        let time = self.now + self.delays[slot];
        self.schedule(time, Work::Drive(index, generation, values));
      }
    }
  }

  fn driver_values(&self, target: &Target, value: Logic) -> Vec<(usize, Logic)> {
    let mut parts = Vec::new();
    self.split(target, value, &mut parts);
    let mut values: Vec<(usize, Logic)> = Vec::new();
    for write in parts {
      let width = self.design.signals[write.signal].width;
      match values.iter_mut().find(|(signal, _)| *signal == write.signal) {
        Some((_, driven)) => *driven = driven.insert(write.offset, write.value),
        None => values.push((write.signal, Logic::z(width).insert(write.offset, write.value))),
      }
    }
    values
  }

  fn set_drivers(&mut self, assign: usize, values: Vec<(usize, Logic)>) {
    let previous = std::mem::replace(&mut self.drivers[assign], values);
    let mut touched: Vec<usize> = previous.iter().map(|(signal, _)| *signal).collect();
    for (signal, _) in &self.drivers[assign] {
      if !touched.contains(signal) {
        touched.push(*signal);
      }
    }
    for signal in touched {
      self.refresh_net(signal);
    }
  }

  fn internal_value(&self, signal: usize) -> Logic {
    let width = self.design.signals[signal].width;
    let mut value = Logic::z(width);
    for &assign in &self.net_drivers[signal] {
      if let Some((_, driven)) = self.drivers[assign].iter().find(|(target, _)| *target == signal) {
        value = value.resolve(driven);
      }
    }
    value
  }

  fn net_value(&self, signal: usize) -> Logic {
    let mut value = self.internal_value(signal);
    for (pin, info) in self.design.pins.iter().enumerate() {
      if info.signal == signal && info.direction != Direction::Output {
        value = value.with(info.bit, match (value.get(info.bit), self.external[pin]) {
          (Bit::Z, theirs) => theirs,
          (ours, Bit::Z) => ours,
          (ours, theirs) if ours == theirs => ours,
          _ => Bit::X,
        });
      }
    }
    value
  }

  fn refresh_net(&mut self, signal: usize) {
    let value = self.net_value(signal);
    self.update(signal, value);
  }

  fn apply(&mut self, write: Write) {
    let value = self.values[write.signal].insert(write.offset, write.value);
    self.update(write.signal, value);
  }

  fn update(&mut self, signal: usize, value: Logic) {
    let before = self.values[signal];
    if before.identical(&value) {
      return;
    }
    self.values[signal] = value;
    for index in 0..self.readers[signal].len() {
      let assign = self.readers[signal][index];
      if !self.pending_eval[assign] {
        self.pending_eval[assign] = true;
        self.active.push_back(Work::Eval(assign));
      }
    }
    for process in 0..self.processes.len() {
      let Some(triggers) = &self.processes[process].waiting else { continue };
      let fired = triggers.iter().any(|trigger| {
        trigger.signal == signal
          && match trigger.bit {
            Some(bit) => edge_fired(trigger.edge, before.get(bit), value.get(bit)),
            None => true,
          }
      });
      if fired {
        self.processes[process].waiting = None;
        self.active.push_back(Work::Resume(process));
      }
    }
  }

  fn split(&self, target: &Target, value: Logic, into: &mut Vec<Write>) {
    match target {
      Target::Whole(signal) => into.push(Write { signal: *signal, offset: 0, value }),
      Target::Slice(signal, offset, width) => into.push(Write {
        signal: *signal,
        offset: *offset,
        value: value.resize(*width),
      }),
      Target::Bit(signal, index) => {
        let offset = self
          .eval(index)
          .value()
          .and_then(|index| self.design.signals[*signal].offset(index as i64));
        if let Some(offset) = offset {
          into.push(Write { signal: *signal, offset, value: value.resize(1) });
        }
      }
      Target::Concat(parts) => {
        let mut lsb = 0;
        for part in parts.iter().rev() {
          let width = part.width(&self.design.signals);
          self.split(part, value.slice(lsb, width), into);
          lsb += width;
        }
      }
    }
  }

  fn execute(&mut self, process: usize) {
    let design = Rc::clone(&self.design);
    let code = &design.processes[process].code;
    let mut pc = self.processes[process].pc;
    let mut steps = 0;
    loop {
      steps += 1;
      if steps > STEP_BUDGET || pc >= code.len() {
        self.stalled |= steps > STEP_BUDGET;
        self.processes[process].done = true;
        return;
      }
      match &code[pc] {
        Instr::Assign { target, value, nonblocking, delay } => {
          let value = self.eval(value);
          let mut writes = Vec::new();
          self.split(target, value, &mut writes);
          pc += 1;
          match (delay, nonblocking) {
            (None, false) => writes.into_iter().for_each(|write| self.apply(write)),
            (None, true) => self.nonblocking.extend(writes),
            (Some(slot), true) => {
              let time = self.now + self.delays[*slot];
              self.schedule(time, Work::Writes(writes));
            }
            (Some(slot), false) => {
              let time = self.now + self.delays[*slot];
              self.schedule(time, Work::Writes(writes));
              self.schedule(time, Work::Resume(process));
              self.processes[process].pc = pc;
              return;
            }
          }
        }
        Instr::Jump(target) => pc = *target,
        Instr::Branch { condition, otherwise } => {
          pc = if self.eval(condition).is_true() { pc + 1 } else { *otherwise };
        }
        Instr::Delay(slot) => {
          let time = self.now + self.delays[*slot];
          self.schedule(time, Work::Resume(process));
          self.processes[process].pc = pc + 1;
          return;
        }
        Instr::Wait(triggers) => {
          self.processes[process].waiting = Some(triggers.clone());
          self.processes[process].pc = pc + 1;
          return;
        }
        Instr::Halt => {
          self.processes[process].done = true;
          return;
        }
      }
    }
  }

  fn param(&self, index: usize, width: u32) -> Logic {
    let value = self.params.get(index).copied().unwrap_or(f64::NAN);
    if value.is_finite() && value.fract() == 0.0 {
      Logic::from_u64(value as i64 as u64, width)
    } else {
      Logic::x(width)
    }
  }

  fn eval(&self, expr: &DExpr) -> Logic {
    match expr {
      DExpr::Const(value) => *value,
      DExpr::Param(index, width) => self.param(*index, *width),
      DExpr::Signal(signal) => self.values[*signal],
      DExpr::Index(signal, index) => {
        let offset = self
          .eval(index)
          .value()
          .and_then(|index| self.design.signals[*signal].offset(index as i64));
        match offset {
          Some(offset) => self.values[*signal].slice(offset, 1),
          None => Logic::x(1),
        }
      }
      DExpr::Slice(signal, offset, width) => self.values[*signal].slice(*offset, *width),
      DExpr::Unary(op, value) => {
        let value = self.eval(value);
        match op {
          UOp::Not => Logic::bit(invert(value.truth())),
          UOp::BitNot => value.not(),
          UOp::Neg => value.neg(),
          UOp::ReduceAnd => Logic::bit(value.reduce_and()),
          UOp::ReduceOr => Logic::bit(value.reduce_or()),
          UOp::ReduceXor => Logic::bit(value.reduce_xor()),
          UOp::ReduceNand => Logic::bit(invert(value.reduce_and())),
          UOp::ReduceNor => Logic::bit(invert(value.reduce_or())),
          UOp::ReduceXnor => Logic::bit(invert(value.reduce_xor())),
        }
      }
      DExpr::Binary(op, left, right) => {
        let (a, b) = (self.eval(left), self.eval(right));
        match op {
          BOp::And => Logic::bit(match (a.truth(), b.truth()) {
            (Bit::Zero, _) | (_, Bit::Zero) => Bit::Zero,
            (Bit::One, Bit::One) => Bit::One,
            _ => Bit::X,
          }),
          BOp::Or => Logic::bit(match (a.truth(), b.truth()) {
            (Bit::One, _) | (_, Bit::One) => Bit::One,
            (Bit::Zero, Bit::Zero) => Bit::Zero,
            _ => Bit::X,
          }),
          BOp::BitAnd => a.and(&b),
          BOp::BitOr => a.or(&b),
          BOp::BitXor => a.xor(&b),
          BOp::BitXnor => a.xnor(&b),
          BOp::Eq => Logic::bit(a.equals(&b)),
          BOp::Ne => Logic::bit(invert(a.equals(&b))),
          BOp::CaseEq => Logic::bit(if a.identical(&b) { Bit::One } else { Bit::Zero }),
          BOp::CaseNe => Logic::bit(if a.identical(&b) { Bit::Zero } else { Bit::One }),
          BOp::Lt => Logic::bit(a.less(&b)),
          BOp::Le => Logic::bit(a.less_equal(&b)),
          BOp::Gt => Logic::bit(b.less(&a)),
          BOp::Ge => Logic::bit(b.less_equal(&a)),
          BOp::Shl => a.shl(&b),
          BOp::Shr => a.shr(&b),
          BOp::Add => a.add(&b),
          BOp::Sub => a.sub(&b),
          BOp::Mul => a.mul(&b),
          BOp::Div => a.div(&b),
          BOp::Rem => a.rem(&b),
          BOp::Pow => a.pow(&b),
        }
      }
      DExpr::Ternary(condition, yes, no) => match self.eval(condition).truth() {
        Bit::One => self.eval(yes),
        Bit::Zero => self.eval(no),
        _ => merge(&self.eval(yes), &self.eval(no)),
      },
      DExpr::Concat(parts) => Logic::concat(&parts.iter().map(|part| self.eval(part)).collect::<Vec<_>>()),
      DExpr::Resize(value, width) => self.eval(value).resize(*width),
    }
  }
}

fn collect_targets(target: &Target, into: &mut Vec<usize>) {
  match target {
    Target::Whole(signal) | Target::Bit(signal, _) | Target::Slice(signal, ..) => {
      if !into.contains(signal) {
        into.push(*signal);
      }
    }
    Target::Concat(parts) => parts.iter().for_each(|part| collect_targets(part, into)),
  }
}
