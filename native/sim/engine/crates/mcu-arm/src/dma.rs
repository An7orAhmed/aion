use crate::Stm32;

const DMA_BASE: u32 = 0x4002_6000;
const FLAG_SHIFT: [u32; 4] = [0, 6, 16, 22];
const IRQS: [u32; 16] = [11, 12, 13, 14, 15, 16, 17, 47, 56, 57, 58, 59, 60, 68, 69, 70];
pub(crate) const STREAMS: usize = 16;
pub(crate) const DMA_IRQS: [u32; 16] = IRQS;
const HALF: u32 = 0x10;
const COMPLETE: u32 = 0x20;
const ENABLE: u32 = 1;
const CIRCULAR: u32 = 1 << 8;
const MEMORY_INCREMENT: u32 = 1 << 10;

pub(crate) fn stream_base(stream: usize) -> u32 {
  DMA_BASE + 0x400 * (stream as u32 / 8) + 0x10 + 0x18 * (stream as u32 % 8)
}

fn status_address(stream: usize) -> u32 {
  DMA_BASE + 0x400 * (stream as u32 / 8) + if stream % 8 >= 4 { 4 } else { 0 }
}

fn flag_shift(stream: usize) -> u32 {
  FLAG_SHIFT[stream % 4]
}

pub(crate) fn is_dma(address: u32) -> bool {
  (DMA_BASE..DMA_BASE + 0x800).contains(&address)
}

impl Stm32 {
  fn dma_raise(&mut self, stream: usize, flags: u32) {
    let address = status_address(stream);
    let status = self.reg(address);
    self.set_reg(address, status | flags << flag_shift(stream));
  }

  pub(crate) fn dma_stream_for(&self, peripheral: u32, to_memory: bool) -> Option<usize> {
    (0..STREAMS).find(|&stream| {
      let base = stream_base(stream);
      let control = self.reg(base);
      control & ENABLE != 0 && self.reg(base + 8) == peripheral && ((control >> 6) & 3 == 0) == to_memory
    })
  }

  pub(crate) fn dma_store(&mut self, stream: usize, value: u32) {
    let base = stream_base(stream);
    let control = self.reg(base);
    let remaining = self.reg(base + 4) & 0xFFFF;
    if remaining == 0 {
      return;
    }
    let size = 1u32 << ((control >> 13) & 3);
    let reload = self.dma_reload[stream];
    let index = reload.saturating_sub(remaining);
    let address = self.reg(base + 0xC).wrapping_add(if control & MEMORY_INCREMENT != 0 { index * size } else { 0 });
    match size {
      1 => self.write8(address, value as u8),
      2 => self.write16(address, value as u16),
      _ => self.write32(address, value),
    }
    let mut left = remaining - 1;
    let mut flags = 0;
    if left == reload / 2 {
      flags |= HALF;
    }
    if left == 0 {
      flags |= COMPLETE;
      if control & CIRCULAR != 0 {
        left = reload;
      } else {
        self.set_reg(base, control & !ENABLE);
      }
    }
    self.set_reg(base + 4, left);
    if flags != 0 {
      self.dma_raise(stream, flags);
    }
  }

  pub(crate) fn dma_finish(&mut self, stream: usize) {
    let base = stream_base(stream);
    let control = self.reg(base);
    self.set_reg(base + 4, 0);
    self.set_reg(base, control & !ENABLE);
    self.dma_raise(stream, HALF | COMPLETE);
  }

  pub(crate) fn dma_read_block(&mut self, stream: usize) -> Vec<u8> {
    let base = stream_base(stream);
    let control = self.reg(base);
    let count = self.reg(base + 4) & 0xFFFF;
    let start = self.reg(base + 0xC);
    let step = if control & MEMORY_INCREMENT != 0 { 1 << ((control >> 13) & 3) } else { 0 };
    (0..count).map(|index| self.read8(start.wrapping_add(index * step))).collect()
  }

  pub(crate) fn dma_write(&mut self, address: u32, value: u32) {
    let offset = address & 0x3FF;
    let controller = (address - DMA_BASE) / 0x400;
    match offset {
      0x08 | 0x0C => {
        let status = address - 8;
        let current = self.reg(status);
        self.set_reg(status, current & !value);
      }
      0x00 | 0x04 => {}
      _ => {
        let stream = (controller * 8 + (offset - 0x10) / 0x18) as usize;
        let base = stream_base(stream);
        let before = self.reg(base);
        self.set_reg(address, value);
        if address == base && before & ENABLE == 0 && value & ENABLE != 0 {
          self.dma_reload[stream] = self.reg(base + 4) & 0xFFFF;
          self.dma_started(stream);
        }
      }
    }
  }

  pub(crate) fn dma_irqs(&self, mut raise: impl FnMut(u32, bool)) {
    for controller in 0..2u32 {
      let low = self.reg(DMA_BASE + 0x400 * controller);
      let high = self.reg(DMA_BASE + 0x400 * controller + 4);
      if low | high == 0 {
        continue;
      }
      for local in 0..8usize {
        let stream = controller as usize * 8 + local;
        let flags = (if local >= 4 { high } else { low }) >> flag_shift(local) & 0x3D;
        if flags == 0 {
          continue;
        }
        let base = stream_base(stream);
        let control = self.reg(base);
        let enabled = (control & 0x1E) << 1 | (self.reg(base + 0x14) >> 7 & 1);
        raise(IRQS[stream], flags & enabled != 0);
      }
    }
  }
}
