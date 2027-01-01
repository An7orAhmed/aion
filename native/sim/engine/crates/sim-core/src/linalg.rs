pub struct DenseMatrix {
  size: usize,
  values: Vec<f64>,
}

const PIVOT_TOLERANCE: f64 = 1e-13;

impl DenseMatrix {
  pub fn new(size: usize) -> Self {
    Self {
      size,
      values: vec![0.0; size * size],
    }
  }

  pub fn size(&self) -> usize {
    self.size
  }

  pub fn clear(&mut self) {
    self.values.fill(0.0);
  }

  pub fn add(&mut self, row: usize, column: usize, value: f64) {
    self.values[row * self.size + column] += value;
  }

  pub fn get(&self, row: usize, column: usize) -> f64 {
    self.values[row * self.size + column]
  }

  pub fn solve(&mut self, rhs: &mut [f64]) -> Result<(), usize> {
    let size = self.size;
    let scale = self
      .values
      .iter()
      .fold(0.0_f64, |max, value| max.max(value.abs()));
    for column in 0..size {
      let (pivot_row, pivot) = (column..size)
        .map(|row| (row, self.values[row * size + column].abs()))
        .fold(
          (column, -1.0),
          |best, next| if next.1 > best.1 { next } else { best },
        );
      if pivot <= PIVOT_TOLERANCE * scale || pivot == 0.0 {
        return Err(column);
      }
      if pivot_row != column {
        for index in 0..size {
          self
            .values
            .swap(column * size + index, pivot_row * size + index);
        }
        rhs.swap(column, pivot_row);
      }
      let diagonal = self.values[column * size + column];
      for row in column + 1..size {
        let factor = self.values[row * size + column] / diagonal;
        if factor == 0.0 {
          continue;
        }
        for index in column..size {
          self.values[row * size + index] -= factor * self.values[column * size + index];
        }
        rhs[row] -= factor * rhs[column];
      }
    }
    for row in (0..size).rev() {
      let tail: f64 = (row + 1..size)
        .map(|index| self.values[row * size + index] * rhs[index])
        .sum();
      rhs[row] = (rhs[row] - tail) / self.values[row * size + row];
    }
    Ok(())
  }
}

#[cfg(test)]
mod tests {
  use super::DenseMatrix;

  #[test]
  fn solves_with_pivoting() {
    let mut matrix = DenseMatrix::new(3);
    for (row, column, value) in [
      (0, 1, 1.0),
      (0, 2, 2.0),
      (1, 0, 3.0),
      (1, 2, 1.0),
      (2, 0, 1.0),
      (2, 1, 1.0),
    ] {
      matrix.add(row, column, value);
    }
    let mut rhs = [8.0, 6.0, 3.0];
    matrix.solve(&mut rhs).unwrap();
    for (got, want) in rhs.iter().zip([1.0, 2.0, 3.0]) {
      assert!((got - want).abs() < 1e-12);
    }
  }

  #[test]
  fn reports_singular_row() {
    let mut matrix = DenseMatrix::new(2);
    for (row, column, value) in [(0, 0, 1.0), (0, 1, 1.0), (1, 0, 2.0), (1, 1, 2.0)] {
      matrix.add(row, column, value);
    }
    assert!(matrix.solve(&mut [1.0, 2.0]).is_err());
  }
}
