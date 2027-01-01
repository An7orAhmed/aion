use std::cmp::Reverse;
use std::collections::{BTreeSet, BinaryHeap};

const NONE: usize = usize::MAX;
const SINGULAR_RATIO: f64 = 1e-18;
const PIVOT_RATIO: f64 = 1e-3;

#[derive(Clone, Debug)]
pub struct SparseMatrix {
  size: usize,
  col_start: Vec<usize>,
  rows: Vec<usize>,
  values: Vec<f64>,
}

impl SparseMatrix {
  pub fn from_entries(size: usize, entries: impl IntoIterator<Item = (usize, usize)>) -> Self {
    let mut columns: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); size];
    for (row, column) in entries {
      columns[column].insert(row);
    }
    let mut col_start = vec![0];
    let mut rows = Vec::new();
    for column in &columns {
      rows.extend(column);
      col_start.push(rows.len());
    }
    let values = vec![0.0; rows.len()];
    Self {
      size,
      col_start,
      rows,
      values,
    }
  }

  pub fn size(&self) -> usize {
    self.size
  }

  pub fn nonzeros(&self) -> usize {
    self.rows.len()
  }

  pub fn slot(&self, row: usize, column: usize) -> Option<usize> {
    let range = self.col_start[column]..self.col_start[column + 1];
    self.rows[range.clone()]
      .binary_search(&row)
      .ok()
      .map(|offset| range.start + offset)
  }

  pub fn clear(&mut self) {
    self.values.fill(0.0);
  }

  pub fn add_at(&mut self, slot: usize, value: f64) {
    self.values[slot] += value;
  }

  pub fn get(&self, row: usize, column: usize) -> f64 {
    self.slot(row, column).map_or(0.0, |slot| self.values[slot])
  }

  fn column(&self, column: usize) -> impl Iterator<Item = (usize, f64)> + '_ {
    let range = self.col_start[column]..self.col_start[column + 1];
    self.rows[range.clone()]
      .iter()
      .copied()
      .zip(self.values[range].iter().copied())
  }

  fn column_scale(&self, column: usize) -> f64 {
    self
      .column(column)
      .fold(0.0, |max, (_, value)| max.max(value.abs()))
  }
}

pub fn minimum_degree(matrix: &SparseMatrix) -> Vec<usize> {
  let size = matrix.size;
  let mut adjacency: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); size];
  for column in 0..size {
    for (row, _) in matrix.column(column) {
      if row != column {
        adjacency[row].insert(column);
        adjacency[column].insert(row);
      }
    }
  }
  let mut heap: BinaryHeap<Reverse<(usize, usize)>> = (0..size)
    .map(|node| Reverse((adjacency[node].len(), node)))
    .collect();
  let mut eliminated = vec![false; size];
  let mut order = Vec::with_capacity(size);
  while let Some(Reverse((degree, node))) = heap.pop() {
    if eliminated[node] || degree != adjacency[node].len() {
      continue;
    }
    eliminated[node] = true;
    order.push(node);
    let neighbors: Vec<usize> = std::mem::take(&mut adjacency[node]).into_iter().collect();
    for &neighbor in &neighbors {
      adjacency[neighbor].remove(&node);
      for &other in &neighbors {
        if other != neighbor {
          adjacency[neighbor].insert(other);
        }
      }
    }
    for &neighbor in &neighbors {
      heap.push(Reverse((adjacency[neighbor].len(), neighbor)));
    }
  }
  order
}

#[derive(Clone, Debug)]
pub struct SparseLu {
  size: usize,
  order: Vec<usize>,
  pivot_row: Vec<usize>,
  diag: Vec<f64>,
  l_start: Vec<usize>,
  l_rows: Vec<usize>,
  l_values: Vec<f64>,
  u_start: Vec<usize>,
  u_steps: Vec<usize>,
  u_values: Vec<f64>,
}

pub enum Refactor {
  Done,
  NeedsPivoting,
}

impl SparseLu {
  pub fn factor(matrix: &SparseMatrix, order: &[usize]) -> Result<SparseLu, usize> {
    let size = matrix.size;
    let mut lu = SparseLu {
      size,
      order: order.to_vec(),
      pivot_row: Vec::with_capacity(size),
      diag: Vec::with_capacity(size),
      l_start: vec![0],
      l_rows: Vec::new(),
      l_values: Vec::new(),
      u_start: vec![0],
      u_steps: Vec::new(),
      u_values: Vec::new(),
    };
    let mut pinv = vec![NONE; size];
    let mut work = vec![0.0; size];
    let mut mark = vec![NONE; size];
    let mut reach = Vec::new();
    let mut stack: Vec<(usize, usize)> = Vec::new();
    for (step, &column) in order.iter().enumerate() {
      reach.clear();
      for (start, _) in matrix.column(column) {
        if mark[start] == step {
          continue;
        }
        mark[start] = step;
        stack.push((start, 0));
        while let Some(top) = stack.last_mut() {
          let (row, position) = *top;
          let pivot_step = pinv[row];
          let children = if pivot_step == NONE {
            &[][..]
          } else {
            &lu.l_rows[lu.l_start[pivot_step]..lu.l_start[pivot_step + 1]]
          };
          if position < children.len() {
            top.1 += 1;
            let child = children[position];
            if mark[child] != step {
              mark[child] = step;
              stack.push((child, 0));
            }
          } else {
            stack.pop();
            reach.push(row);
          }
        }
      }
      for (row, value) in matrix.column(column) {
        work[row] = value;
      }
      for &row in reach.iter().rev() {
        let pivot_step = pinv[row];
        if pivot_step == NONE {
          continue;
        }
        let value = work[row];
        lu.u_steps.push(pivot_step);
        lu.u_values.push(value);
        for index in lu.l_start[pivot_step]..lu.l_start[pivot_step + 1] {
          work[lu.l_rows[index]] -= lu.l_values[index] * value;
        }
      }
      let mut best = NONE;
      let mut best_abs = 0.0;
      for &row in &reach {
        if pinv[row] == NONE && work[row].abs() > best_abs {
          best = row;
          best_abs = work[row].abs();
        }
      }
      if best == NONE || best_abs <= SINGULAR_RATIO * matrix.column_scale(column) {
        return Err(column);
      }
      if pinv[column] == NONE
        && mark[column] == step
        && work[column].abs() >= PIVOT_RATIO * best_abs
      {
        best = column;
      }
      let pivot = work[best];
      pinv[best] = step;
      lu.pivot_row.push(best);
      lu.diag.push(pivot);
      for &row in &reach {
        if pinv[row] == NONE {
          lu.l_rows.push(row);
          lu.l_values.push(work[row] / pivot);
        }
        work[row] = 0.0;
      }
      lu.l_start.push(lu.l_rows.len());
      lu.u_start.push(lu.u_steps.len());
    }
    Ok(lu)
  }

  pub fn refactor(
    &mut self,
    matrix: &SparseMatrix,
    work: &mut Vec<f64>,
  ) -> Result<Refactor, usize> {
    work.clear();
    work.resize(self.size, 0.0);
    for step in 0..self.size {
      let column = self.order[step];
      for (row, value) in matrix.column(column) {
        work[row] = value;
      }
      for index in self.u_start[step]..self.u_start[step + 1] {
        let pivot_step = self.u_steps[index];
        let value = work[self.pivot_row[pivot_step]];
        self.u_values[index] = value;
        for l_index in self.l_start[pivot_step]..self.l_start[pivot_step + 1] {
          work[self.l_rows[l_index]] -= self.l_values[l_index] * value;
        }
      }
      let pivot = work[self.pivot_row[step]];
      let l_range = self.l_start[step]..self.l_start[step + 1];
      let largest = self.l_rows[l_range.clone()]
        .iter()
        .fold(0.0f64, |max, &row| max.max(work[row].abs()));
      let tiny = SINGULAR_RATIO * matrix.column_scale(column);
      let healthy = pivot.abs() > tiny && pivot.abs() >= PIVOT_RATIO * largest;
      if healthy {
        self.diag[step] = pivot;
        for index in l_range.clone() {
          self.l_values[index] = work[self.l_rows[index]] / pivot;
        }
      }
      for index in self.u_start[step]..self.u_start[step + 1] {
        work[self.pivot_row[self.u_steps[index]]] = 0.0;
      }
      for index in l_range {
        work[self.l_rows[index]] = 0.0;
      }
      work[self.pivot_row[step]] = 0.0;
      if !healthy {
        return Ok(Refactor::NeedsPivoting);
      }
    }
    Ok(Refactor::Done)
  }

  pub fn solve(&self, rhs: &mut [f64], work: &mut Vec<f64>) {
    for step in 0..self.size {
      let value = rhs[self.pivot_row[step]];
      if value != 0.0 {
        for index in self.l_start[step]..self.l_start[step + 1] {
          rhs[self.l_rows[index]] -= self.l_values[index] * value;
        }
      }
    }
    work.clear();
    work.extend(self.pivot_row.iter().map(|&row| rhs[row]));
    for step in (0..self.size).rev() {
      let value = work[step] / self.diag[step];
      work[step] = value;
      if value != 0.0 {
        for index in self.u_start[step]..self.u_start[step + 1] {
          work[self.u_steps[index]] -= self.u_values[index] * value;
        }
      }
    }
    for (step, &column) in self.order.iter().enumerate() {
      rhs[column] = work[step];
    }
  }

  pub fn fill(&self) -> usize {
    self.l_rows.len() + self.u_steps.len() + self.size
  }
}

#[derive(Clone, Debug, Default)]
pub struct LinearSolver {
  order: Option<Vec<usize>>,
  lu: Option<SparseLu>,
  work: Vec<f64>,
  pub factorizations: usize,
  pub refactorizations: usize,
}

impl LinearSolver {
  pub fn factor(&mut self, matrix: &SparseMatrix) -> Result<(), usize> {
    if let Some(lu) = &mut self.lu
      && let Refactor::Done = lu.refactor(matrix, &mut self.work)?
    {
      self.refactorizations += 1;
      return Ok(());
    }
    let order = self.order.get_or_insert_with(|| minimum_degree(matrix));
    self.lu = None;
    self.lu = Some(SparseLu::factor(matrix, order)?);
    self.factorizations += 1;
    Ok(())
  }

  pub fn solve(&mut self, rhs: &mut [f64]) {
    let lu = self.lu.as_ref().expect("factor before solve");
    lu.solve(rhs, &mut self.work);
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::linalg::DenseMatrix;

  struct Lcg(u64);

  impl Lcg {
    fn next(&mut self) -> f64 {
      self.0 = self
        .0
        .wrapping_mul(6364136223846793005)
        .wrapping_add(1442695040888963407);
      ((self.0 >> 11) as f64) / ((1u64 << 53) as f64)
    }
  }

  fn random_system(
    size: usize,
    seed: u64,
    zero_diagonals: bool,
  ) -> (Vec<(usize, usize, f64)>, Vec<f64>) {
    let mut random = Lcg(seed);
    let mut entries = Vec::new();
    for row in 0..size {
      let diagonal_zero = zero_diagonals && row % 3 == 0;
      if !diagonal_zero {
        entries.push((row, row, 4.0 + random.next()));
      }
      for _ in 0..3 {
        let column = (random.next() * size as f64) as usize % size;
        if column != row {
          entries.push((row, column, random.next() - 0.5));
          entries.push((column, row, random.next() - 0.5));
        }
      }
      if diagonal_zero {
        let partner = (row + 1) % size;
        entries.push((row, partner, 1.0));
        entries.push((partner, row, 1.0));
      }
    }
    let rhs = (0..size).map(|_| random.next() * 10.0 - 5.0).collect();
    (entries, rhs)
  }

  fn assemble(size: usize, entries: &[(usize, usize, f64)]) -> (SparseMatrix, DenseMatrix) {
    let mut sparse =
      SparseMatrix::from_entries(size, entries.iter().map(|&(row, column, _)| (row, column)));
    let mut dense = DenseMatrix::new(size);
    for &(row, column, value) in entries {
      let slot = sparse.slot(row, column).unwrap();
      sparse.add_at(slot, value);
      dense.add(row, column, value);
    }
    (sparse, dense)
  }

  fn assert_matches(
    size: usize,
    entries: &[(usize, usize, f64)],
    rhs: &[f64],
    solver: &mut LinearSolver,
  ) {
    let (sparse, mut dense) = assemble(size, entries);
    solver.factor(&sparse).unwrap();
    let mut sparse_rhs = rhs.to_vec();
    solver.solve(&mut sparse_rhs);
    let mut dense_rhs = rhs.to_vec();
    dense.solve(&mut dense_rhs).unwrap();
    for (a, b) in sparse_rhs.iter().zip(&dense_rhs) {
      assert!((a - b).abs() < 1e-9 * b.abs().max(1.0), "{a} vs {b}");
    }
  }

  #[test]
  fn matches_dense_solver_on_random_systems() {
    for (seed, zero_diagonals) in [(1, false), (2, true), (3, true)] {
      let (entries, rhs) = random_system(60, seed, zero_diagonals);
      assert_matches(60, &entries, &rhs, &mut LinearSolver::default());
    }
  }

  #[test]
  fn refactor_reuses_pivots_and_repivots_when_needed() {
    let (entries, rhs) = random_system(40, 7, true);
    let mut solver = LinearSolver::default();
    assert_matches(40, &entries, &rhs, &mut solver);
    let scaled: Vec<_> = entries
      .iter()
      .map(|&(row, column, value)| (row, column, value * 1.5))
      .collect();
    assert_matches(40, &scaled, &rhs, &mut solver);
    assert_eq!((solver.factorizations, solver.refactorizations), (1, 1));

    let mut swapped = vec![(0, 0, 1e-12), (0, 1, 1.0), (1, 0, 1.0), (1, 1, 1.0)];
    let mut small = LinearSolver::default();
    assert_matches(
      2,
      &[(0, 0, 5.0), (0, 1, 1.0), (1, 0, 1.0), (1, 1, 1.0)],
      &[1.0, 2.0],
      &mut small,
    );
    assert_matches(2, &swapped, &[1.0, 2.0], &mut small);
    assert_eq!(small.factorizations, 2);
    swapped[0].2 = 0.0;
    assert_matches(2, &swapped, &[1.0, 2.0], &mut small);
  }

  #[test]
  fn reports_singular_column() {
    let entries = [(0, 0, 1.0), (1, 1, 0.0), (0, 1, 0.0)];
    let (sparse, _) = assemble(2, &entries);
    let mut solver = LinearSolver::default();
    assert_eq!(solver.factor(&sparse), Err(1));
  }

  #[test]
  fn minimum_degree_eliminates_leaves_first() {
    let star: Vec<(usize, usize)> = (1..6)
      .flat_map(|leaf| [(0, leaf), (leaf, 0), (leaf, leaf)])
      .chain([(0, 0)])
      .collect();
    let matrix = SparseMatrix::from_entries(6, star);
    let order = minimum_degree(&matrix);
    assert_eq!(order.len(), 6);
    assert_ne!(order[0], 0);
  }
}
