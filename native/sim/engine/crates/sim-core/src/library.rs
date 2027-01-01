use std::collections::BTreeMap;
use std::rc::Rc;

use khdl::{Diagnostic, Model, ModuleAst, ModelInfo, compile_with, parse};

#[derive(Clone, Default)]
pub struct Library {
  models: BTreeMap<String, Rc<Model>>,
  modules: Vec<ModuleAst>,
}

impl Library {
  pub fn from_sources<'s>(sources: impl IntoIterator<Item = &'s str>) -> Result<Self, (usize, Vec<Diagnostic>)> {
    let sources: Vec<&str> = sources.into_iter().collect();
    let mut library = Library::default();
    for (index, source) in sources.iter().enumerate() {
      library.modules.extend(parse(source).map_err(|errors| (index, errors))?);
    }
    for (index, source) in sources.iter().enumerate() {
      for model in compile_with(source, &library.modules).map_err(|errors| (index, errors))? {
        library.models.insert(model.name.clone(), Rc::new(model));
      }
    }
    Ok(library)
  }

  pub fn compile(&self, source: &str) -> Result<Vec<Model>, Vec<Diagnostic>> {
    compile_with(source, &self.modules)
  }

  pub fn add_source(&mut self, source: &str) -> Result<Vec<String>, Vec<Diagnostic>> {
    let models = compile_with(source, &self.modules)?;
    self.modules.extend(parse(source)?);
    let names = models.iter().map(|model| model.name.clone()).collect();
    for model in models {
      self.models.insert(model.name.clone(), Rc::new(model));
    }
    Ok(names)
  }

  pub fn get(&self, name: &str) -> Option<Rc<Model>> {
    self.models.get(name).cloned()
  }

  pub fn infos(&self) -> Vec<ModelInfo> {
    self.models.values().map(|model| model.info()).collect()
  }
}
