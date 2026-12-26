import { fetchJson, withQuery } from '../../../core/web.js'
import { round } from '../../engineering/server/numbers.js'
import { balance } from './balance.js'
import { WEIGHTS, readFormula, weightOf } from './elements.js'

const PUBCHEM = 'https://pubchem.ncbi.nlm.nih.gov/rest'
const CRYSTALS = 'https://alexandria.icams.rub.de/pbe/v1'
const FACTS = ['Boiling Point', 'Melting Point', 'Density', 'Solubility', 'Flash Point']
const MAX_LINES = 2

function mass({ formula, grams, moles }) {
  const read = readFormula(formula)
  const weight = weightOf(read)
  return {
    formula,
    'g per mol': round(weight, 6),
    share: Object.fromEntries([...read.atoms].map(([name, count]) => [name, `${round(WEIGHTS.get(name) * count / weight * 100, 4)} %`])),
    ...(grams !== undefined ? { moles: round(grams / weight, 5) } : {}),
    ...(moles !== undefined ? { grams: round(moles * weight, 5) } : {})
  }
}

function solution({ formula, molar, litres, purity, stock }) {
  if (!(molar > 0 && litres > 0)) throw new Error('"molar" and "litres" must be above 0')
  if (stock !== undefined) {
    if (!(stock > molar)) throw new Error('"stock" must be stronger than "molar"')
    const take = molar * litres / stock
    return { 'take ml of stock': round(take * 1000, 5), 'fill up to ml': round(litres * 1000, 6), note: 'Acid goes into water, never water into acid' }
  }
  if (!formula) throw new Error('Give "formula" to weigh a solid, or "stock" to dilute')
  if (!(purity > 0 && purity <= 100)) throw new Error('"purity" is above 0 up to 100')
  const weight = weightOf(readFormula(formula))
  return { grams: round(molar * litres * weight / purity * 100, 5), 'fill up to ml': round(litres * 1000, 6), 'g per mol': round(weight, 6), note: 'Check if the bottle holds a form with water, like CuSO4·5H2O' }
}

const linesOf = section => section ? [...(section.Information || []), ...(section.Section || []).flatMap(linesOf)] : []
const textOf = ({ Value }) => (Value?.StringWithMarkup || []).map(({ String: text }) => text.trim()).filter(Boolean)
async function heading(id, name) {
  try {
    const { Record } = await fetchJson(withQuery(`${PUBCHEM}/pug_view/data/compound/${id}/JSON`, { heading: name }))
    return Record.Section.flatMap(linesOf)
  } catch (error) {
    if ([400, 404].includes(error.status) || /answered 400/.test(error.message)) return []
    throw error
  }
}

async function compound({ name }) {
  const missing = `PubChem knows no compound "${name}"`
  const { PropertyTable } = await fetchJson(`${PUBCHEM}/pug/compound/name/${encodeURIComponent(name)}/property/Title,MolecularFormula,MolecularWeight,IUPACName,XLogP,ConnectivitySMILES/JSON`, { missing })
  const [found] = PropertyTable.Properties
  const facts = {}
  for (const fact of FACTS) {
    const lines = (await heading(found.CID, fact)).flatMap(textOf)
    if (lines.length) facts[fact.toLowerCase()] = [...new Set(lines)].slice(0, MAX_LINES).map(line => line.slice(0, 160))
  }
  const danger = await heading(found.CID, 'GHS Classification')
  const first = title => textOf(danger.find(({ Name }) => Name === title) || {})
  return {
    name: found.Title,
    formula: found.MolecularFormula,
    'g per mol': Number(found.MolecularWeight),
    iupac: found.IUPACName,
    smiles: found.ConnectivitySMILES,
    'log p': found.XLogP,
    ...facts,
    signal: first('Signal')[0] || 'not given',
    dangers: first('GHS Hazard Statements').slice(0, 12),
    source: `https://pubchem.ncbi.nlm.nih.gov/compound/${found.CID}`,
    note: 'Values come from several sources. Read the safety data sheet of your supplier before use'
  }
}

const shared = (a, b) => b ? shared(b, a % b) : a

async function crystal({ formula, limit }) {
  const { atoms } = readFormula(formula)
  const part = [...atoms.values()].reduce(shared)
  const reduced = [...atoms].sort(([a], [b]) => a < b ? -1 : 1).map(([name, count]) => `${name}${count === part ? '' : count / part}`).join('')
  const fields = ['space_group', 'hull_distance', 'formation_energy_per_atom', 'band_gap'].map(name => `_alexandria_${name}`)
  const { data } = await fetchJson(withQuery(`${CRYSTALS}/structures`, { filter: `chemical_formula_reduced="${reduced}"`, page_limit: 100, response_fields: fields.join(',') }))
  if (!data?.length) throw new Error(`Alexandria has no crystal ${formula}`)
  const list = data.map(({ id, attributes }) => ({ id, ...Object.fromEntries(fields.map(field => [field.replace('_alexandria_', ''), attributes[field]])) }))
  return {
    crystals: list.sort((a, b) => a.hull_distance - b.hull_distance).slice(0, Math.min(Math.max(1, limit), 20)).map(item => ({ id: item.id, 'space group': item.space_group, 'band gap eV': round(item.band_gap, 4), 'formation eV per atom': round(item.formation_energy_per_atom, 4), 'above stable eV': round(Math.max(0, item.hull_distance), 3) })),
    source: 'Alexandria, https://alexandria.icams.rub.de',
    note: 'Computed values, not measured. 0 above stable means stable. Computed band gaps are often too low'
  }
}

export const tools = { mass, balance, solution, compound, crystal }
