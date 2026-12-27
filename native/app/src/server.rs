use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const ANSWER: Duration = Duration::from_millis(1500);
const START: Duration = Duration::from_secs(30);
const STOP: Duration = Duration::from_secs(3);
const STEP: Duration = Duration::from_millis(40);
const WATCH: Duration = Duration::from_secs(2);
const TAKE_OVER: Duration = Duration::from_secs(12);

pub struct Server {
  pub port: u16,
  home: PathBuf,
  child: Mutex<Option<Child>>,
  is_leaving: AtomicBool,
}

#[derive(PartialEq)]
enum Port {
  Free,
  Aion,
  Other,
}

impl Server {
  pub fn new(home: PathBuf) -> Self {
    let port = std::env::var("PORT").ok().and_then(|port| port.parse().ok()).unwrap_or(9999);
    Self { port, home, child: Mutex::default(), is_leaving: AtomicBool::new(false) }
  }

  pub fn address(&self) -> String {
    format!("http://localhost:{}/", self.port)
  }

  pub fn ensure(&self) -> Result<(), String> {
    match self.look() {
      Port::Aion => return Ok(()),
      Port::Other => return Err(format!("Another program uses port {}", self.port)),
      Port::Free => self.start().map_err(|error| format!("AION could not start: {error}"))?,
    }
    let begin = Instant::now();
    while begin.elapsed() < START {
      if self.look() == Port::Aion {
        return Ok(());
      }
      if self.has_ended() {
        return Err("AION stopped while starting. See ~/.aion/logs/app.log".into());
      }
      std::thread::sleep(STEP);
    }
    Err("AION did not start in time. See ~/.aion/logs/app.log".into())
  }

  pub fn watch(&self) {
    let mut free_since = None;
    while !self.is_leaving.load(Ordering::Relaxed) {
      std::thread::sleep(WATCH);
      if !self.is_free() {
        free_since = None;
        continue;
      }
      let since = *free_since.get_or_insert_with(Instant::now);
      if (self.has_ended() || since.elapsed() >= TAKE_OVER) && !self.is_leaving.load(Ordering::Relaxed) {
        let _ = self.start();
        free_since = None;
      }
    }
  }

  fn is_free(&self) -> bool {
    TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, self.port)), ANSWER).is_err()
  }

  pub fn stop(&self) {
    self.is_leaving.store(true, Ordering::Relaxed);
    let Some(mut child) = self.child.lock().unwrap().take() else { return };
    unsafe { libc::kill(child.id() as i32, libc::SIGTERM) };
    let begin = Instant::now();
    while begin.elapsed() < STOP {
      if matches!(child.try_wait(), Ok(Some(_)) | Err(_)) {
        return;
      }
      std::thread::sleep(STEP);
    }
    let _ = child.kill();
    let _ = child.wait();
  }

  fn has_ended(&self) -> bool {
    self.child.lock().unwrap().as_mut().is_some_and(|child| matches!(child.try_wait(), Ok(Some(_))))
  }

  fn start(&self) -> std::io::Result<()> {
    let tools = std::env::current_exe()?.parent().map(Path::to_path_buf).unwrap_or_default();
    let log = self.log()?;
    let child = Command::new(tools.join("node"))
      .arg(self.home.join("server.js"))
      .current_dir(&self.home)
      .env("PORT", self.port.to_string())
      .env("AION_SHELL", "1")
      .env("AION_RENDER", tools.join("aion-render"))
      .stdin(Stdio::null())
      .stdout(log.try_clone()?)
      .stderr(log)
      .spawn()?;
    *self.child.lock().unwrap() = Some(child);
    Ok(())
  }

  fn log(&self) -> std::io::Result<File> {
    let folder = PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".aion/logs");
    fs::create_dir_all(&folder)?;
    OpenOptions::new().create(true).append(true).open(folder.join("app.log"))
  }

  fn look(&self) -> Port {
    let place = SocketAddr::from((Ipv4Addr::LOCALHOST, self.port));
    let Ok(mut socket) = TcpStream::connect_timeout(&place, ANSWER) else { return Port::Free };
    let _ = socket.set_read_timeout(Some(ANSWER));
    let asked = write!(socket, "GET / HTTP/1.1\r\nHost: localhost:{}\r\nConnection: close\r\n\r\n", self.port);
    let mut answer = Vec::new();
    let _ = socket.take(64 * 1024).read_to_end(&mut answer);
    if asked.is_ok() && String::from_utf8_lossy(&answer).contains("<title>AION") { Port::Aion } else { Port::Other }
  }
}
