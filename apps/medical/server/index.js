import { fetchJson, fetchText, withQuery } from '../../../core/web.js'

const NOTE = 'For reference, not for diagnosis or treatment. Check with a clinician'
const PUBMED = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils'
const MOST = 25
const CLIP = 2500
const count = limit => Math.min(Math.max(1, Math.round(limit)), MOST)
const round = (number, digits = 1) => Number(number.toFixed(digits))
const has = (...values) => values.every(value => value !== undefined)

function between(name, value, low, high) {
  if (value !== undefined && !(value >= low && value <= high)) throw new Error(`"${name}" must be ${low} to ${high}, check the unit`)
}

async function papers({ q, limit }) {
  const { esearchresult } = await fetchJson(withQuery(`${PUBMED}/esearch.fcgi`, { db: 'pubmed', retmode: 'json', sort: 'relevance', retmax: count(limit), term: q }))
  if (!esearchresult.idlist?.length) return []
  const { result } = await fetchJson(withQuery(`${PUBMED}/esummary.fcgi`, { db: 'pubmed', retmode: 'json', id: esearchresult.idlist.join(',') }))
  return result.uids.map(id => {
    const { title, fulljournalname, pubdate, authors = [], pubtype = [] } = result[id]
    return { id, title, authors: `${authors.slice(0, 3).map(({ name }) => name).join(', ')}${authors.length > 3 ? ' and others' : ''}`, journal: fulljournalname, date: pubdate, type: pubtype.join(', '), link: `https://pubmed.ncbi.nlm.nih.gov/${id}/` }
  })
}

async function abstract({ id }) {
  if (!/^\d{1,9}$/.test(id)) throw new Error('"id" is a number from medical.papers')
  return (await fetchText(withQuery(`${PUBMED}/efetch.fcgi`, { db: 'pubmed', id, rettype: 'abstract', retmode: 'text' }))).trim()
}

const PARTS = {
  overview: ['indications_and_usage', 'mechanism_of_action', 'contraindications'],
  dose: ['dosage_and_administration', 'dosage_forms_and_strengths'],
  warnings: ['boxed_warning', 'contraindications', 'warnings_and_cautions', 'warnings'],
  interactions: ['drug_interactions'],
  'side effects': ['adverse_reactions'],
  pregnancy: ['pregnancy', 'use_in_specific_populations']
}
const LABEL = 'https://api.fda.gov/drug/label.json'
const isMix = name => /,|\band\b|\//i.test(name)
const US_NAMES = { paracetamol: 'acetaminophen', salbutamol: 'albuterol', adrenaline: 'epinephrine', noradrenaline: 'norepinephrine', glibenclamide: 'glyburide', frusemide: 'furosemide', lignocaine: 'lidocaine', pethidine: 'meperidine', rifampicin: 'rifampin', ciclosporin: 'cyclosporine', aciclovir: 'acyclovir' }
const drugName = name => {
  const plain = name.replace(/["\\]/g, '').trim()
  return US_NAMES[plain.toLowerCase()] || plain
}

const namesFor = field => wanted => fetchJson(withQuery(LABEL, { search: `openfda.${field}:"${wanted}"`, count: 'openfda.generic_name.exact' })).then(({ results }) => results, error => {
  if (error.status === 404) return []
  throw error
})
const byGeneric = namesFor('generic_name')
const byBrand = namesFor('brand_name')

async function findDrug(wanted, missing) {
  const starts = ({ term }) => term.toLowerCase().startsWith(wanted.toLowerCase())
  const order = (a, b) => isMix(a.term) - isMix(b.term) || starts(b) - starts(a) || b.count - a.count
  const [generics, brands] = [(await byGeneric(wanted)).toSorted(order), await byBrand(wanted)]
  const isGeneric = (generics[0]?.count || 0) >= (brands[0]?.count || 0)
  const [best, ...others] = isGeneric ? generics : brands
  if (!best) throw new Error(missing)
  return { generic: best.term, match: { ...(isGeneric ? {} : { 'found by brand': wanted }), ...(others.length ? { 'other matches': others.slice(0, 5).map(({ term }) => term) } : {}) } }
}

async function drug({ name, part }) {
  const wanted = drugName(name)
  const missing = `No US label for "${wanted}", try the generic name`
  const { generic, match } = await findDrug(wanted, missing)
  const search = `openfda.generic_name.exact:"${generic}"`
  const withPart = `${search} AND (${PARTS[part].map(key => `_exists_:${key}`).join(' OR ')})`
  const { results: [label] } = await fetchJson(withQuery(LABEL, { search: withPart, limit: 1 })).catch(error => {
    if (error.status !== 404) throw error
    return fetchJson(withQuery(LABEL, { search, limit: 1 }), { missing })
  })
  const mix = isMix(generic) ? { warning: `This label is for a combination: ${generic}` } : {}
  const found = PARTS[part].filter(key => label[key]).map(key => [key.replaceAll('_', ' '), label[key].join('\n').slice(0, CLIP)])
  return { drug: generic, ...match, ...mix, brand: label.openfda.brand_name?.slice(0, 5).join(', '), label: `${label.effective_time.slice(0, 4)}-${label.effective_time.slice(4, 6)}-${label.effective_time.slice(6, 8)}`, ...(found.length ? Object.fromEntries(found) : { [part]: 'Not in this label' }), source: 'openFDA', note: NOTE }
}

async function reactions({ name }) {
  const wanted = drugName(name)
  const { results } = await fetchJson(withQuery('https://api.fda.gov/drug/event.json', { search: `patient.drug.openfda.generic_name:"${wanted}"`, count: 'patient.reaction.reactionmeddrapt.exact' }), { missing: `No reports for "${wanted}"` })
  return { reactions: results.slice(0, 20).map(({ term, count: reports }) => ({ reaction: term.toLowerCase(), reports })), note: 'Reports do not prove that the drug was the cause, and they are not rates' }
}

async function trials({ condition, treatment, open, limit }) {
  const { studies } = await fetchJson(withQuery('https://clinicaltrials.gov/api/v2/studies', { 'query.cond': condition, 'query.intr': treatment, 'filter.overallStatus': open ? 'RECRUITING' : undefined, pageSize: count(limit), format: 'json' }))
  return studies.map(({ protocolSection: study }) => ({
    id: study.identificationModule.nctId,
    title: study.identificationModule.briefTitle,
    state: study.statusModule.overallStatus.toLowerCase().replaceAll('_', ' '),
    phase: study.designModule?.phases?.join(', '),
    people: study.designModule?.enrollmentInfo?.count,
    treatment: study.armsInterventionsModule?.interventions?.map(({ name }) => name).join(', '),
    countries: [...new Set(study.contactsLocationsModule?.locations?.map(({ country }) => country))].slice(0, 6).join(', '),
    link: `https://clinicaltrials.gov/study/${study.identificationModule.nctId}`
  }))
}

function body({ kg, cm, sex }) {
  between('kg', kg, 2, 400)
  between('cm', cm, 40, 250)
  const bmi = kg / (cm / 100) ** 2
  const group = [[18.5, 'underweight'], [25, 'normal'], [30, 'overweight']].find(([limit]) => bmi < limit)?.[1] || 'obese'
  return { bmi: round(bmi), 'adult group (WHO)': group, 'surface m² (Mosteller)': round(Math.sqrt(kg * cm / 3600), 2), ...(sex && cm > 152 ? { 'ideal kg (Devine)': round((sex === 'male' ? 50 : 45.5) + 2.3 * (cm / 2.54 - 60)) } : {}), note: NOTE }
}

function kidney({ creatinine, age, sex, kg }) {
  between('creatinine', creatinine, 0.1, 25)
  between('age', age, 18, 120)
  between('kg', kg, 20, 400)
  const isFemale = sex === 'female'
  const share = creatinine / (isFemale ? 0.7 : 0.9)
  const rate = 142 * Math.min(share, 1) ** (isFemale ? -0.241 : -0.302) * Math.max(share, 1) ** -1.2 * 0.9938 ** age * (isFemale ? 1.012 : 1)
  const stage = [[15, 'G5'], [30, 'G4'], [45, 'G3b'], [60, 'G3a'], [90, 'G2']].find(([limit]) => rate < limit)?.[1] || 'G1'
  return { 'eGFR mL/min/1.73m² (CKD-EPI 2021)': Math.round(rate), 'range': stage, ...(kg ? { 'clearance mL/min (Cockcroft Gault)': Math.round((140 - age) * kg / (72 * creatinine) * (isFemale ? 0.85 : 1)) } : {}), note: NOTE }
}

function heart({ qt, rate, systolic, diastolic }) {
  between('qt', qt, 150, 800)
  between('rate', rate, 20, 300)
  between('systolic', systolic, 40, 300)
  between('diastolic', diastolic, 20, 200)
  const out = {}
  if (has(qt, rate)) Object.assign(out, { 'QTc ms (Bazett)': Math.round(qt / Math.sqrt(60 / rate)), 'QTc ms (Fridericia)': Math.round(qt / Math.cbrt(60 / rate)) })
  if (has(systolic, diastolic)) {
    if (systolic <= diastolic) throw new Error('"systolic" must be above "diastolic"')
    out['mean pressure mmHg'] = Math.round(diastolic + (systolic - diastolic) / 3)
  }
  if (!Object.keys(out).length) throw new Error('Give qt and rate, or systolic and diastolic')
  return { ...out, note: NOTE }
}

function labs({ sodium, chloride, bicarbonate, calcium, albumin, cholesterol, hdl, triglycerides }) {
  between('sodium', sodium, 90, 200)
  between('chloride', chloride, 50, 160)
  between('calcium', calcium, 3, 20)
  between('albumin', albumin, 0.5, 7)
  const out = {}
  if (has(sodium, chloride, bicarbonate)) {
    const gap = sodium - chloride - bicarbonate
    out['anion gap mmol/L'] = round(gap)
    if (has(albumin)) out['anion gap for albumin mmol/L'] = round(gap + 2.5 * (4 - albumin))
  }
  if (has(calcium, albumin)) out['corrected calcium mg/dL'] = round(calcium + 0.8 * (4 - albumin))
  if (has(cholesterol, hdl, triglycerides)) out['LDL mg/dL (Friedewald)'] = triglycerides < 400 ? Math.round(cholesterol - hdl - triglycerides / 5) : 'Not valid with triglycerides of 400 or more'
  if (!Object.keys(out).length) throw new Error('Give sodium, chloride and bicarbonate, or calcium and albumin, or cholesterol, hdl and triglycerides')
  return { ...out, note: NOTE }
}

export const tools = { papers, abstract, drug, reactions, trials, body, kidney, heart, labs }
