/**
 * Mock da API — permite rodar o frontend sem Supabase e sem o backend Python.
 *
 *   npm run mock     (porta 8000, o proxy do Vite aponta para cá)
 *   npm run dev      (porta 5173)
 *
 * Login: demo@financas.app / 123456
 *
 * Espelha as regras do backend que importam para a interface (recorrência,
 * janela de fatura, sinal do cofre, dedup de OFX). Estado em memória: reiniciar
 * volta ao seed. NÃO é o backend — é um dublê para desenvolver a interface.
 */
import http from 'node:http'
import { randomUUID } from 'node:crypto'

const PORT = 8000
const TOKEN = 'mock-token-demo'
const now = new Date()
const Y = now.getFullYear()
const M = now.getMonth() + 1

const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const lastDay = (y, m) => new Date(y, m, 0).getDate()
const round2 = (v) => Math.round(v * 100) / 100
const monthKey = (y, m) => `${y}-${m}`
const inMonth = (dateStr, y, m) => {
  const [yy, mm] = dateStr.split('-').map(Number)
  return yy === y && mm === m
}
const addMonths = (y, m, delta) => {
  const i = m - 1 + delta
  return [y + Math.floor(i / 12), ((i % 12) + 12) % 12 + 1]
}
const monthsBetween = ([y1, m1], [y2, m2]) => (y2 - y1) * 12 + (m2 - m1)

const DEFAULT_PROMPT =
  'Você é um consultor financeiro pessoal. Responda em português do Brasil, ' +
  'de forma direta e prática, usando os dados financeiros do usuário.'

const db = {
  user: {
    id: randomUUID(),
    name: 'Arthur',
    email: 'demo@financas.app',
    password: '123456',
    telegram_linked: false,
  },
  nextCategoryId: 13,
  categories: [
    { id: 1, name: 'Moradia', icon: '🏠', is_global: true },
    { id: 2, name: 'Transporte', icon: '🚗', is_global: true },
    { id: 3, name: 'Alimentação', icon: '🍽️', is_global: true },
    { id: 4, name: 'Trabalho', icon: '💼', is_global: true },
    { id: 5, name: 'Saúde', icon: '💊', is_global: true },
    { id: 6, name: 'Educação', icon: '🎓', is_global: true },
    { id: 7, name: 'Lazer', icon: '🎭', is_global: true },
    { id: 8, name: 'Beleza', icon: '💈', is_global: true },
    { id: 9, name: 'Pet', icon: '🐾', is_global: true },
    { id: 10, name: 'Financeiro', icon: '💳', is_global: true },
    { id: 11, name: 'Assinaturas', icon: '📱', is_global: true },
    { id: 12, name: 'Outros', icon: '🔧', is_global: true },
  ],
  expenses: [],
  incomes: [],
  vault: [],          // amount com sinal: + depósito, − saque
  bills: [],
  plans: [],
  cards: [],
  ofxImports: new Set(),
  resets: new Map(),
  goals: {},
  budgets: {},
  ai: { provider: null, api_key: null, model: null, system_prompt: DEFAULT_PROMPT },
}

// ============================================================ regras de negócio
const goalPercent = (y, m) => db.goals[monthKey(y, m)] ?? 10

// ---- contas ----
function billInMonth(bill, y, m) {
  if (bill.recurring) {
    const [sy, sm] = bill.start.split('-').map(Number)
    if (y < sy || (y === sy && m < sm)) return null
    if (bill.recurring_until) {
      const [uy, um] = bill.recurring_until.split('-').map(Number)
      if (y > uy || (y === uy && m > um)) return null
    }
    return iso(y, m, Math.min(bill.due_day ?? 1, lastDay(y, m)))
  }
  if (bill.due_date && inMonth(bill.due_date, y, m)) return bill.due_date
  return null
}

function billsFor(y, m) {
  return db.bills
    .map((b) => {
      const due = billInMonth(b, y, m)
      return due ? { ...b, due, paid: Boolean(b.paid[monthKey(y, m)]) } : null
    })
    .filter(Boolean)
    .sort((a, b) => a.due.localeCompare(b.due))
}

// ---- renda recorrente: uma linha valendo em vários meses ----
function incomeActiveIn(income, y, m) {
  if (!income.recurring) return false
  const [sy, sm] = income.date.split('-').map(Number)
  if (y < sy || (y === sy && m < sm)) return false
  if (income.recurring_until) {
    const [uy, um] = income.recurring_until.split('-').map(Number)
    if (y > uy || (y === uy && m > um)) return false
  }
  return true
}

const resolveIncomeDate = (income, y, m) =>
  income.recurring ? iso(y, m, Math.min(income.recurring_day ?? 1, lastDay(y, m)))
                   : income.date

function incomesFor(y, m) {
  return db.incomes
    .filter((i) => (i.recurring ? incomeActiveIn(i, y, m) : inMonth(i.date, y, m)))
    .map((i) => ({ ...i, date: resolveIncomeDate(i, y, m) }))
    .sort((a, b) => b.date.localeCompare(a.date))
}

const incomeTotal = (y, m) => incomesFor(y, m).reduce((s, i) => s + i.amount, 0)
const vaultBalance = () => db.vault.reduce((s, v) => s + v.amount, 0)

// ---- resumo do mês ----
function summary(y, m) {
  const exps = db.expenses.filter((e) => inMonth(e.date, y, m))
  const total_income = incomeTotal(y, m)
  const total_expenses = exps.reduce((s, e) => s + e.amount, 0)
  const total_saved = db.vault.filter((v) => inMonth(v.date, y, m))
    .reduce((s, v) => s + v.amount, 0)
  const pct = goalPercent(y, m)
  const balance = total_income - total_expenses
  const spending_cap = total_income * (100 - pct) / 100

  const byCat = new Map()
  for (const e of exps) {
    const c = db.categories.find((c) => c.id === e.category_id)
    const prev = byCat.get(e.category_id)
      ?? { category: c?.name ?? '?', icon: c?.icon ?? '🔧', total: 0 }
    prev.total += e.amount
    byCat.set(e.category_id, prev)
  }

  const survival = exps.filter((e) => e.essential).reduce((s, e) => s + e.amount, 0)
    + billsFor(y, m).filter((b) => b.essential && !b.paid).reduce((s, b) => s + b.amount, 0)

  return {
    year: y, month: m, total_income, total_expenses, balance, total_saved,
    goal_amount: total_income * pct / 100, goal_percent: pct,
    goal_reached: (balance + total_saved) >= total_income * pct / 100,
    expense_ratio: total_income ? total_expenses / total_income * 100 : 0,
    spending_cap,
    cap_used_percent: spending_cap > 0 ? total_expenses / spending_cap * 100 : 0,
    survival_total: survival,
    by_category: [...byCat.values()].sort((a, b) => b.total - a.total),
  }
}

// ---- planejador de compras ----
function buildInstallments(total, n, startIso) {
  const [sy, sm, sd] = startIso.split('-').map(Number)
  const base = round2(total / n)
  return Array.from({ length: n }, (_, i) => {
    const [y, m] = addMonths(sy, sm, i)
    return {
      amount: i === n - 1 ? round2(total - base * (n - 1)) : base,
      due: iso(y, m, Math.min(sd, lastDay(y, m))),
    }
  })
}

function baselineOf(getTotal, startBack) {
  const values = []
  for (let back = startBack; back <= startBack + 3 && values.length < 3; back++) {
    const [y, m] = addMonths(Y, M, -back)
    const total = getTotal(y, m)
    if (total > 0) values.push(total)
  }
  return values.length ? round2(values.reduce((a, b) => a + b, 0) / values.length) : 0
}

const baselineIncome = () => baselineOf(incomeTotal, 0)
const baselineExpenses = () => baselineOf(
  (y, m) => db.expenses.filter((e) => inMonth(e.date, y, m)).reduce((s, e) => s + e.amount, 0),
  1,   // ignora o mês corrente, que está pela metade
)

function monthCommitments(y, m) {
  return db.expenses.filter((e) => inMonth(e.date, y, m)).reduce((s, e) => s + e.amount, 0)
    + billsFor(y, m).filter((b) => !b.paid).reduce((s, b) => s + b.amount, 0)
}

const VERDICT_RANK = { ok: 0, meta: 1, cofre: 2, critico: 3 }

function monthVerdict(freeAfter, goalAmount, hitsSurvival, vaultCovers) {
  if (hitsSurvival || (freeAfter < 0 && !vaultCovers)) return 'critico'
  if (freeAfter < 0) return 'cofre'
  if (freeAfter < goalAmount) return 'meta'
  return 'ok'
}

function purchaseImpact() {
  const start = [Y, M]
  const plans = db.plans.filter((p) => p.status === 'planejada')
  const schedules = new Map(
    plans.map((p) => [p.id, buildInstallments(p.amount, p.installments, p.target_date)]))

  const perMonth = new Map()
  for (const p of plans) {
    schedules.get(p.id).forEach((inst, idx) => {
      const [dy, dm] = inst.due.split('-').map(Number)
      const key = (monthsBetween(start, [dy, dm]) < 0 ? start : [dy, dm]).join('-')
      if (!perMonth.has(key)) perMonth.set(key, [])
      perMonth.get(key).push({
        plan_id: p.id, name: p.name, amount: inst.amount,
        installment: idx + 1, installments: p.installments, priority: p.priority,
      })
    })
  }

  let horizon = 6
  for (const key of perMonth.keys()) {
    const [y, m] = key.split('-').map(Number)
    horizon = Math.max(horizon, monthsBetween(start, [y, m]) + 1)
  }
  horizon = Math.min(horizon, 24)

  const base = baselineIncome()
  const baseExpenses = baselineExpenses()
  const balance = vaultBalance()
  let vaultRunning = balance
  const months = []

  for (let offset = 0; offset < horizon; offset++) {
    const [y, m] = addMonths(Y, M, offset)
    const realIncome = incomeTotal(y, m)
    const projected = !(realIncome > 0)
    const income = projected ? base : realIncome

    const concrete = monthCommitments(y, m)
    const committed = offset > 0 ? Math.max(concrete, baseExpenses) : concrete
    const s = summary(y, m)
    const items = perMonth.get(`${y}-${m}`) ?? []
    const planned = items.reduce((acc, i) => acc + i.amount, 0)

    const freeAfter = income - committed - planned
    const goalAmount = income * goalPercent(y, m) / 100
    const hitsSurvival = planned > (income - s.survival_total)
    const vaultNeeded = freeAfter < 0 ? -freeAfter : 0
    const vaultCovers = vaultNeeded <= vaultRunning
    vaultRunning -= Math.min(vaultNeeded, vaultRunning)

    months.push({
      year: y, month: m, income, projected_income: projected,
      committed, projected_expenses: committed > concrete,
      survival: s.survival_total, planned,
      free_before: income - committed, free_after: freeAfter, goal_amount: goalAmount,
      hits_survival: hitsSurvival, vault_needed: vaultNeeded, vault_after: vaultRunning,
      verdict: monthVerdict(freeAfter, goalAmount, hitsSurvival, vaultCovers),
      items,
    })
  }

  const byKey = new Map(months.map((m) => [`${m.year}-${m.month}`, m]))
  const planVerdicts = plans.map((p) => {
    const schedule = schedules.get(p.id)
    const verdict = schedule
      .map((inst) => {
        const [dy, dm] = inst.due.split('-').map(Number)
        const key = (monthsBetween(start, [dy, dm]) < 0 ? start : [dy, dm]).join('-')
        return byKey.get(key)
      })
      .filter(Boolean)
      .reduce((worst, m) => (VERDICT_RANK[m.verdict] > VERDICT_RANK[worst] ? m.verdict : worst),
              'ok')

    const installment = schedule[0].amount
    const [ty, tm] = p.target_date.split('-').map(Number)
    // Só compra à vista recebe sugestão de adiar: deslocar um parcelamento
    // inteiro não se descreve com um mês só.
    let suggested = null
    if ((verdict === 'cofre' || verdict === 'critico') && p.installments === 1) {
      for (const m of months) {
        if (monthsBetween([ty, tm], [m.year, m.month]) <= 0) continue
        if (m.free_after >= installment) {
          suggested = `${m.year}-${String(m.month).padStart(2, '0')}`
          break
        }
      }
    }
    const remaining = Math.max(monthsBetween(start, [ty, tm]), 0)
    return {
      plan_id: p.id, verdict, installment_amount: installment,
      monthly_saving: remaining > 0 ? round2(p.amount / remaining) : p.amount,
      months_until: remaining, suggested_month: suggested,
    }
  })

  return {
    vault_balance: balance,
    baseline_income: base,
    baseline_expenses: baseExpenses,
    total_planned: plans.reduce((s, p) => s + p.amount, 0),
    months,
    plans: planVerdicts,
  }
}

// ---- fatura de cartão ----
function invoiceClosingDate(card, y, m) {
  let [cy, cm] = [y, m]
  if (card.closing_day >= card.due_day) [cy, cm] = addMonths(y, m, -1)
  return iso(cy, cm, Math.min(card.closing_day, lastDay(cy, cm)))
}

function invoiceWindow(card, y, m) {
  const closing = invoiceClosingDate(card, y, m)
  const [cy, cm] = closing.split('-').map(Number)
  const [py, pm] = addMonths(cy, cm, -1)
  return [iso(py, pm, Math.min(card.closing_day, lastDay(py, pm))), closing]
}

function cardInvoice(card, y, m) {
  const [start, closing] = invoiceWindow(card, y, m)
  const expenses = db.expenses
    .filter((e) => e.card_id === card.id && e.date > start && e.date <= closing)
    .sort((a, b) => a.date.localeCompare(b.date))
  const total = expenses.reduce((s, e) => s + e.amount, 0)
  return {
    card_id: card.id, card_name: card.name, closing,
    due: iso(y, m, Math.min(card.due_day, lastDay(y, m))),
    period_start: start, total, card_limit: card.card_limit,
    limit_used_percent: card.card_limit ? total / card.card_limit * 100 : null,
    expenses: expenses.map((e) => ({
      id: e.id, date: e.date, amount: e.amount,
      description: e.description, category_id: e.category_id,
    })),
  }
}

// ---- OFX (porta em JS do app/ofx.py) ----
function ofxTag(block, name) {
  const m = new RegExp(`<${name}>([^<\\r\\n]*)`, 'i').exec(block)
  return (m ? m[1].trim() : '') || null
}

function ofxDate(value) {
  if (!value) return null
  const d = value.replace(/[^0-9]/g, '').slice(0, 8)
  if (d.length !== 8) return null
  const [y, mo, day] = [+d.slice(0, 4), +d.slice(4, 6), +d.slice(6, 8)]
  if (mo < 1 || mo > 12 || day < 1 || day > lastDay(y, mo)) return null
  return iso(y, mo, day)
}

function ofxAmount(value) {
  if (!value) return null
  let c = value.trim().replace(/\s/g, '')
  c = c.includes(',') && c.includes('.') ? c.replace(/\./g, '').replace(',', '.')
                                         : c.replace(',', '.')
  const n = Number(c)
  return Number.isFinite(n) ? n : null
}

function ofxMemo(block) {
  const memo = ofxTag(block, 'MEMO')
  const name = ofxTag(block, 'NAME')
  let parts = [name, memo].filter(Boolean)
  if (parts.length === 2) {
    if (parts[0].toLowerCase().includes(parts[1].toLowerCase())) parts = [parts[0]]
    else if (parts[1].toLowerCase().includes(parts[0].toLowerCase())) parts = [parts[1]]
  }
  return parts.join(' — ').replace(/\s+/g, ' ').trim().slice(0, 160)
}

function parseOfx(text) {
  let blocks = [...text.matchAll(/<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi)].map((m) => m[1])
  if (!blocks.length) {
    blocks = [...text.matchAll(/<STMTTRN>([\s\S]*?)(?=<STMTTRN>|<\/BANKTRANLIST>|$)/gi)]
      .map((m) => m[1])
  }
  const transactions = []
  const seen = new Set()
  blocks.forEach((block, index) => {
    const amount = ofxAmount(ofxTag(block, 'TRNAMT'))
    const posted = ofxDate(ofxTag(block, 'DTPOSTED'))
    if (amount === null || !posted || amount === 0) return
    const fitid = ofxTag(block, 'FITID') || `sem-fitid-${posted}-${amount}-${index}`
    if (seen.has(fitid)) return
    seen.add(fitid)
    transactions.push({
      fitid, posted, amount, memo: ofxMemo(block) || 'Lançamento sem descrição',
      trntype: (ofxTag(block, 'TRNTYPE') || 'OTHER').toUpperCase(),
    })
  })
  transactions.sort((a, b) => a.posted.localeCompare(b.posted))
  return {
    account: ofxTag(text, 'ACCTID'),
    bank: ofxTag(text, 'BANKID') || ofxTag(text, 'ORG'),
    start: ofxDate(ofxTag(text, 'DTSTART')),
    end: ofxDate(ofxTag(text, 'DTEND')),
    transactions,
  }
}

const KEYWORD_CATEGORIES = {
  Moradia: ['aluguel', 'condominio', 'energia', 'enel', 'sabesp', 'agua', 'iptu'],
  Transporte: ['posto', 'ipiranga', 'shell', 'combustivel', 'uber', '99app', 'pedagio', 'ipva'],
  'Alimentação': ['supermercado', 'mercado', 'atacadao', 'carrefour', 'pao de acucar',
                  'padaria', 'restaurante', 'ifood', 'rappi', 'acougue'],
  'Saúde': ['farmacia', 'drogaria', 'drogasil', 'hospital', 'clinica', 'unimed'],
  'Educação': ['faculdade', 'escola', 'curso', 'udemy', 'alura', 'livraria'],
  Lazer: ['cinema', 'netflix', 'spotify', 'steam', 'hotel', 'airbnb', 'latam'],
  Beleza: ['barbearia', 'salao', 'cabeleireiro'],
  Pet: ['petshop', 'petz', 'cobasi', 'veterinaria'],
  Financeiro: ['fatura', 'transferencia', 'ted ', 'doc ', 'pix env', 'juros', 'tarifa', 'iof'],
  Assinaturas: ['assinatura', 'icloud', 'microsoft', 'adobe', 'amazon prime', 'hbo',
                'disney', 'vivo', 'claro', 'internet'],
}
const ESSENTIAL_CATEGORIES = new Set(['Moradia', 'Saúde', 'Alimentação', 'Transporte'])

function guessCategory(memo) {
  const text = memo.toLowerCase()
  for (const [name, words] of Object.entries(KEYWORD_CATEGORIES)) {
    const cat = db.categories.find((c) => c.name === name)
    if (cat && words.some((w) => text.includes(w))) {
      return [cat.id, ESSENTIAL_CATEGORIES.has(name)]
    }
  }
  return [db.categories.find((c) => c.name === 'Outros')?.id ?? 12, false]
}

/** Conteúdo do arquivo num corpo multipart/form-data. */
function extractUploadedFile(buffer, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '')
  if (!m) return null
  const boundary = `--${m[1] || m[2]}`
  // latin1 preserva os bytes 1:1 — extrato brasileiro costuma ser cp1252
  for (const part of buffer.toString('latin1').split(boundary)) {
    const sep = part.indexOf('\r\n\r\n')
    if (sep === -1) continue
    if (!/filename=/i.test(part.slice(0, sep))) continue
    return part.slice(sep + 4).replace(/\r\n$/, '')
  }
  return null
}

// ==================================================================== seed
function seed() {
  for (let back = 5; back >= 0; back--) {
    const d = new Date(Y, M - 1 - back, 5)
    const [y, m] = [d.getFullYear(), d.getMonth() + 1]

    if (back === 5) {
      // Salário: UMA linha recorrente, não uma cópia por mês
      db.incomes.push({
        id: randomUUID(), type: 'fixa', amount: 7781.25, description: 'Salário',
        date: iso(y, m, 5), recurring: true, recurring_day: 5, recurring_until: null,
      })
    }
    if (back % 2 === 0) {
      db.incomes.push({
        id: randomUUID(), type: 'extra', amount: 620, description: 'Freela',
        date: iso(y, m, 18), recurring: false, recurring_day: null, recurring_until: null,
      })
    }

    for (const [cat, base, desc, ess, pri, day] of [
      [1, 1850, 'Aluguel', true, 'alta', 5],
      [3, 940.4, 'Mercado', true, 'alta', 8],
      [2, 410, 'Combustível', true, 'media', 10],
      [11, 89.9, 'Streaming', false, 'baixa', 12],
      [7, 320.5, 'Restaurante', false, 'baixa', 20],
      [5, 210, 'Farmácia', true, 'media', 15],
    ]) {
      db.expenses.push({
        id: randomUUID(), category_id: cat,
        amount: round2(base * (0.85 + Math.random() * 0.3)), description: desc,
        status: 'pago', essential: ess, priority: pri, due_day: null,
        date: iso(y, m, day), card_id: null,
      })
    }
    db.vault.push({ id: randomUUID(), amount: 500, description: 'Reserva',
      date: iso(y, m, 25) })
  }

  const startMonth = iso(Y, Math.max(M - 3, 1), 1)
  db.bills.push({ id: randomUUID(), name: 'Aluguel', amount: 1850, category_id: 1,
    recurring: true, recurring_until: null, essential: true, priority: 'alta',
    due_day: 5, due_date: null, start: startMonth, paid: {} })
  db.bills.push({ id: randomUUID(), name: 'Internet', amount: 119.9, category_id: 11,
    recurring: true, recurring_until: null, essential: true, priority: 'media',
    due_day: 12, due_date: null, start: startMonth, paid: {} })
  db.bills.push({ id: randomUUID(), name: 'IPVA', amount: 640, category_id: 2,
    recurring: false, recurring_until: null, essential: false, priority: 'baixa',
    due_day: null, due_date: iso(Y, M, 22), start: iso(Y, M, 1), paid: {} })

  const cardId = randomUUID()
  db.cards.push({ id: cardId, name: 'Roxinho', closing_day: 25, due_day: 5,
    card_limit: 8000, active: true })
  for (const [dia, valor, desc, cat] of [[20, 189.9, 'Mercado no cartão', 3],
                                         [26, 320, 'Restaurante', 7],
                                         [28, 89.9, 'Streaming', 11]]) {
    db.expenses.push({
      id: randomUUID(), category_id: cat, amount: valor, description: desc,
      status: 'pago', essential: false, priority: 'media', due_day: null,
      date: iso(Y, M, Math.min(dia, lastDay(Y, M))), card_id: cardId,
    })
  }

  db.plans.push({ id: randomUUID(), name: 'Notebook novo', amount: 6200, category_id: 4,
    target_date: iso(Y, M, 28), installments: 10, priority: 'alta', use_vault: false,
    notes: 'Trocar o atual, que está morrendo', status: 'planejada' })
  db.plans.push({ id: randomUUID(), name: 'Viagem de fim de ano', amount: 4800,
    category_id: 7, target_date: iso(...addMonths(Y, M, 3), 10), installments: 1,
    priority: 'media', use_vault: true, notes: null, status: 'planejada' })
  db.plans.push({ id: randomUUID(), name: 'Cadeira de escritório', amount: 1450,
    category_id: 4, target_date: iso(...addMonths(Y, M, 1), 15), installments: 3,
    priority: 'baixa', use_vault: false, notes: null, status: 'planejada' })

  db.budgets[3] = 1200
  db.budgets[7] = 400
  db.budgets[2] = 500
}

// ================================================================== HTTP
const json = (res, code, body) => {
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  })
  res.end(JSON.stringify(body))
}
const authed = (req) => (req.headers.authorization ?? '').includes(TOKEN)
const publicUser = () => ({
  id: db.user.id, name: db.user.name, email: db.user.email,
  telegram_linked: db.user.telegram_linked,
})
const aiPublic = () => ({
  connected: Boolean(db.ai.provider),
  provider: db.ai.provider,
  model: db.ai.model,
  api_key_hint: db.ai.api_key ? `••••${db.ai.api_key.slice(-4)}` : null,
  system_prompt: db.ai.system_prompt,
  default_system_prompt: DEFAULT_PROMPT,
  default_models: {
    anthropic: 'claude-opus-4-8', gemini: 'gemini-2.5-flash', openai: 'gpt-4o-mini',
  },
})

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return json(res, 204, {})

  const url = new URL(req.url, 'http://localhost')
  const path = url.pathname
  const q = url.searchParams
  const year = Number(q.get('year')) || Y
  const month = Number(q.get('month')) || M

  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const rawBuffer = Buffer.concat(chunks)
  const raw = rawBuffer.toString('utf8')
  let body = {}
  if (raw && !(req.headers['content-type'] ?? '').startsWith('multipart/')) {
    try { body = JSON.parse(raw) } catch { body = Object.fromEntries(new URLSearchParams(raw)) }
  }

  const seg = path.split('/').filter(Boolean)
  console.log(req.method, path)

  // ----------------------------------------------------------------- auth
  if (path === '/auth/login' && req.method === 'POST') {
    if (body.username === db.user.email && body.password === db.user.password) {
      return json(res, 200, { access_token: TOKEN, token_type: 'bearer' })
    }
    return json(res, 401, { detail: 'E-mail ou senha incorretos' })
  }
  if (path === '/auth/register' && req.method === 'POST') {
    Object.assign(db.user, { name: body.name, email: body.email, password: body.password })
    return json(res, 201, publicUser())
  }
  if (path === '/auth/forgot-password' && req.method === 'POST') {
    // Resposta idêntica exista ou não o e-mail (mesma regra do backend)
    if (body.email === db.user.email) {
      const token = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '')
      db.resets.set(token, { expires: Date.now() + 3600e3, used: false })
      console.log('\n=== E-MAIL DE RECUPERAÇÃO (mock, nada foi enviado) ===')
      console.log(`http://localhost:5173/redefinir-senha?token=${token}`)
      console.log('======================================================\n')
    }
    return json(res, 200, {
      message: 'Se este e-mail estiver cadastrado, o link de recuperação chegou '
        + 'na caixa de entrada. Confira também o spam.',
    })
  }
  if (path === '/auth/reset-password' && req.method === 'POST') {
    const entry = db.resets.get(body.token)
    if (!entry || entry.used || entry.expires <= Date.now()) {
      return json(res, 400, {
        detail: "Link inválido ou expirado. Peça um novo em 'Esqueci minha senha'.",
      })
    }
    if (!body.password || body.password.length < 8) {
      return json(res, 422, { detail: 'A senha precisa ter ao menos 8 caracteres' })
    }
    entry.used = true
    db.user.password = body.password
    return json(res, 200, { message: 'Senha alterada. Faça login com a nova senha.' })
  }

  if (!authed(req)) return json(res, 401, { detail: 'Não autenticado' })

  if (path === '/auth/me') return json(res, 200, publicUser())
  if (path === '/auth/profile' && req.method === 'PUT') {
    if (body.name) db.user.name = body.name
    if (body.email) db.user.email = body.email
    if (body.password) db.user.password = body.password
    return json(res, 200, publicUser())
  }
  if (path === '/auth/telegram-link' && req.method === 'POST') {
    return json(res, 200, {
      code: 'ABC123', instructions: 'Abra o bot no Telegram e envie /vincular ABC123',
    })
  }

  // ------------------------------------------------------------ dashboard
  if (path === '/dashboard/summary') return json(res, 200, summary(year, month))
  if (path === '/dashboard/savings-evolution') {
    let acc = 0
    const points = []
    for (let m = 1; m <= 12; m++) {
      const s = summary(year, m)
      acc += s.total_saved
      points.push({
        year, month: m, saved_in_month: s.total_saved, accumulated: acc,
        balance: s.balance, income: s.total_income, expenses: s.total_expenses,
      })
    }
    return json(res, 200, points)
  }
  if (path === '/dashboard/goal' && req.method === 'PUT') {
    db.goals[monthKey(body.year, body.month)] = body.target_percent
    return json(res, 200, { ok: true })
  }

  // ----------------------------------------------------------- categorias
  if (path === '/categories' && req.method === 'GET') return json(res, 200, db.categories)
  if (path === '/categories' && req.method === 'POST') {
    const c = { id: db.nextCategoryId++, name: body.name, icon: body.icon || '🔧',
      is_global: false }
    db.categories.push(c)
    return json(res, 201, c)
  }
  if (seg[0] === 'categories' && seg[1] && req.method === 'DELETE') {
    const id = Number(seg[1])
    const c = db.categories.find((c) => c.id === id)
    if (c?.is_global) return json(res, 400, { detail: 'Categoria global não pode ser removida' })
    if (db.expenses.some((e) => e.category_id === id)) {
      return json(res, 400, { detail: 'Categoria tem lançamentos' })
    }
    db.categories = db.categories.filter((c) => c.id !== id)
    return json(res, 204, {})
  }

  // ----------------------------------------------------------- orçamentos
  if (path === '/budgets' && req.method === 'GET') {
    const exps = db.expenses.filter((e) => inMonth(e.date, year, month))
    return json(res, 200, Object.entries(db.budgets)
      .filter(([, lim]) => lim > 0)
      .map(([cid, limit]) => {
        const c = db.categories.find((c) => c.id === Number(cid))
        const spent = exps.filter((e) => e.category_id === Number(cid))
          .reduce((s, e) => s + e.amount, 0)
        return { category_id: Number(cid), name: c?.name ?? '?', icon: c?.icon ?? '🔧',
          monthly_limit: limit, spent, percent: limit > 0 ? spent / limit * 100 : 0 }
      })
      .sort((a, b) => b.percent - a.percent))
  }
  if (path === '/budgets' && req.method === 'PUT') {
    if (body.monthly_limit == null) delete db.budgets[body.category_id]
    else db.budgets[body.category_id] = Number(body.monthly_limit)
    return json(res, 200, { ok: true })
  }

  // ------------------------------------------------------------------ IA
  if (path === '/ai/settings' && req.method === 'GET') return json(res, 200, aiPublic())
  if (path === '/ai/settings' && req.method === 'PUT') {
    db.ai.provider = body.provider ?? db.ai.provider
    if (body.api_key) db.ai.api_key = body.api_key
    db.ai.model = body.model || aiPublic().default_models[db.ai.provider] || null
    if (body.system_prompt != null) db.ai.system_prompt = body.system_prompt
    return json(res, 200, aiPublic())
  }
  if (path === '/ai/settings' && req.method === 'DELETE') {
    db.ai = { provider: null, api_key: null, model: null, system_prompt: DEFAULT_PROMPT }
    return json(res, 204, {})
  }
  if (path === '/ai/analyze' && req.method === 'POST') {
    const s = summary(Y, M)
    return json(res, 200, {
      reply: `**[Mock]** Neste mês você recebeu ${s.total_income.toFixed(2)} e gastou `
        + `${s.total_expenses.toFixed(2)} (${s.expense_ratio.toFixed(0)}% da renda). `
        + `O teto é ${s.spending_cap.toFixed(2)} e você usou `
        + `${s.cap_used_percent.toFixed(0)}% dele.`
        + '\n\n_Resposta simulada — conecte uma chave real de IA para valer._',
    })
  }
  if (path === '/ai/chat' && req.method === 'POST') {
    const last = body.messages?.[body.messages.length - 1]?.content ?? ''
    return json(res, 200, {
      reply: `**[Mock]** Você perguntou: "${last}".\n\nEste servidor é um dublê local, `
        + 'sem IA de verdade — mas o fluxo do chat está funcionando.',
    })
  }

  // -------------------------------------------------------------- gastos
  if (path === '/expenses' && req.method === 'GET') {
    return json(res, 200, db.expenses.filter((e) => inMonth(e.date, year, month))
      .sort((a, b) => b.date.localeCompare(a.date)))
  }
  if (path === '/expenses/bulk' && req.method === 'POST') {
    for (const r of body) {
      db.expenses.push({
        id: randomUUID(), category_id: r.category_id, amount: Number(r.amount),
        description: r.description ?? null, status: r.status ?? 'pago',
        essential: r.essential ?? false, priority: r.priority ?? 'media',
        due_day: r.due_day ?? null, date: r.date ?? iso(Y, M, now.getDate()),
        card_id: r.card_id ?? null,
      })
    }
    return json(res, 201, { created: body.length })
  }
  if (path === '/expenses' && req.method === 'POST') {
    const e = {
      id: randomUUID(), category_id: body.category_id, amount: Number(body.amount),
      description: body.description ?? null, status: body.status ?? 'pago',
      essential: body.essential ?? false, priority: body.priority ?? 'media',
      due_day: body.due_day ?? null, date: body.date ?? iso(Y, M, now.getDate()),
      card_id: body.card_id ?? null,
    }
    db.expenses.push(e)
    return json(res, 201, e)
  }
  if (seg[0] === 'expenses' && seg[1] && req.method === 'PUT') {
    const e = db.expenses.find((e) => e.id === seg[1])
    if (!e) return json(res, 404, { detail: 'Gasto não encontrado' })
    Object.assign(e, body, { amount: body.amount != null ? Number(body.amount) : e.amount })
    return json(res, 200, e)
  }
  if (seg[0] === 'expenses' && seg[1] && req.method === 'DELETE') {
    db.expenses = db.expenses.filter((e) => e.id !== seg[1])
    return json(res, 204, {})
  }

  // --------------------------------------------------------------- rendas
  if (path === '/incomes' && req.method === 'GET') {
    return json(res, 200, incomesFor(year, month))
  }
  if (path === '/incomes/bulk' && req.method === 'POST') {
    for (const r of body) {
      db.incomes.push({
        id: randomUUID(), type: r.type ?? 'extra', amount: Number(r.amount),
        description: r.description ?? null, date: r.date ?? iso(Y, M, now.getDate()),
        recurring: false, recurring_day: null, recurring_until: null,
      })
    }
    return json(res, 201, { created: body.length })
  }
  if (path === '/incomes' && req.method === 'POST') {
    const date = body.date ?? iso(Y, M, now.getDate())
    const i = {
      id: randomUUID(), type: body.type ?? 'extra', amount: Number(body.amount),
      description: body.description ?? null, date,
      recurring: Boolean(body.recurring),
      recurring_day: body.recurring ? Number(body.recurring_day ?? +date.slice(8, 10)) : null,
      recurring_until: body.recurring ? (body.recurring_until ?? null) : null,
    }
    db.incomes.push(i)
    return json(res, 201, i)
  }
  if (seg[0] === 'incomes' && seg[1] && req.method === 'PUT') {
    const i = db.incomes.find((i) => i.id === seg[1])
    if (!i) return json(res, 404, { detail: 'Renda não encontrada' })
    Object.assign(i, body, { amount: body.amount != null ? Number(body.amount) : i.amount })
    if (!i.recurring) { i.recurring_day = null; i.recurring_until = null }
    return json(res, 200, i)
  }
  if (seg[0] === 'incomes' && seg[1] && req.method === 'DELETE') {
    db.incomes = db.incomes.filter((i) => i.id !== seg[1])
    return json(res, 204, {})
  }

  // ---------------------------------- cofre (+ depósito, − saque) ----------
  if (path === '/vault' && req.method === 'POST') {
    let amount = Number(body.amount)
    if (body.kind === 'saque') {
      const balance = vaultBalance()
      if (amount > balance) {
        return json(res, 422, {
          detail: `Saque de ${amount.toFixed(2)} maior que o saldo do cofre `
            + `(${balance.toFixed(2)})`,
        })
      }
      amount = -amount
    }
    const v = { id: randomUUID(), amount, description: body.description ?? null,
      date: body.date ?? iso(Y, M, now.getDate()) }
    db.vault.push(v)
    return json(res, 201, { id: v.id })
  }
  if (path === '/vault' && req.method === 'GET') {
    const movements = [...db.vault].sort((a, b) => b.date.localeCompare(a.date))
    const deposited = movements.filter((v) => v.amount > 0).reduce((s, v) => s + v.amount, 0)
    const withdrawn = movements.filter((v) => v.amount < 0).reduce((s, v) => s - v.amount, 0)
    return json(res, 200, { balance: deposited - withdrawn, deposited, withdrawn, movements })
  }
  if (seg[0] === 'vault' && seg[1] && req.method === 'DELETE') {
    db.vault = db.vault.filter((v) => v.id !== seg[1])
    return json(res, 204, {})
  }

  // -------------------------------------------------------------- contas
  if (path === '/bills' && req.method === 'GET') return json(res, 200, billsFor(year, month))
  if (path === '/bills' && req.method === 'POST') {
    const b = {
      id: randomUUID(), name: body.name, amount: Number(body.amount),
      category_id: body.category_id ?? null, recurring: Boolean(body.recurring),
      recurring_until: body.recurring_until ?? null, essential: body.essential ?? false,
      priority: body.priority ?? 'media', due_day: body.due_day ?? null,
      due_date: body.due_date ?? null, start: iso(Y, M, 1), paid: {},
    }
    db.bills.push(b)
    return json(res, 201, { id: b.id })
  }
  if (seg[0] === 'bills' && seg[1] && seg[2] === 'pay' && req.method === 'POST') {
    const b = db.bills.find((b) => b.id === seg[1])
    if (!b) return json(res, 404, { detail: 'Conta não encontrada' })
    const due = billInMonth(b, year, month) ?? iso(year, month, 1)
    const e = {
      id: randomUUID(), category_id: b.category_id ?? 12, amount: b.amount,
      description: b.name, status: 'pago', essential: b.essential,
      priority: b.priority, due_day: b.due_day, date: due, card_id: null,
    }
    db.expenses.push(e)
    b.paid[monthKey(year, month)] = e.id
    return json(res, 201, { expense_id: e.id })
  }
  if (seg[0] === 'bills' && seg[1] && seg[2] === 'pay' && req.method === 'DELETE') {
    const b = db.bills.find((b) => b.id === seg[1])
    if (b) {
      const eid = b.paid[monthKey(year, month)]
      db.expenses = db.expenses.filter((e) => e.id !== eid)
      delete b.paid[monthKey(year, month)]
    }
    return json(res, 204, {})
  }
  if (seg[0] === 'bills' && seg[1] && req.method === 'PUT') {
    const b = db.bills.find((b) => b.id === seg[1])
    if (!b) return json(res, 404, { detail: 'Conta não encontrada' })
    Object.assign(b, body, { amount: body.amount != null ? Number(body.amount) : b.amount })
    return json(res, 200, { ok: true })
  }
  if (seg[0] === 'bills' && seg[1] && req.method === 'DELETE') {
    db.bills = db.bills.filter((b) => b.id !== seg[1])
    return json(res, 204, {})
  }

  // ------------------------------------------------- planejador de compras
  if (path === '/purchase-plans/impact' && req.method === 'GET') {
    return json(res, 200, purchaseImpact())
  }
  if (path === '/purchase-plans' && req.method === 'GET') {
    return json(res, 200,
      [...db.plans].sort((a, b) => a.target_date.localeCompare(b.target_date)))
  }
  if (path === '/purchase-plans' && req.method === 'POST') {
    const p = {
      id: randomUUID(), name: body.name, amount: Number(body.amount),
      category_id: body.category_id ?? null, target_date: body.target_date,
      installments: Number(body.installments) || 1, priority: body.priority ?? 'media',
      use_vault: Boolean(body.use_vault), notes: body.notes ?? null, status: 'planejada',
    }
    db.plans.push(p)
    return json(res, 201, p)
  }
  if (seg[0] === 'purchase-plans' && seg[1] && seg[2] === 'buy' && req.method === 'POST') {
    const p = db.plans.find((p) => p.id === seg[1])
    if (!p) return json(res, 404, { detail: 'Compra planejada não encontrada' })
    if (p.status === 'comprada') return json(res, 409, { detail: 'Compra já registrada' })

    const schedule = buildInstallments(p.amount, p.installments, iso(Y, M, now.getDate()))
    const fromVault = body.from_vault ?? p.use_vault
    let withdrawn = 0
    if (fromVault) {
      const paidNow = schedule[0].amount
      const balance = vaultBalance()
      if (paidNow > balance) {
        return json(res, 422, {
          detail: `O cofre tem ${balance.toFixed(2)} e a compra exige `
            + `${paidNow.toFixed(2)}. Desmarque o uso do cofre ou deposite antes.`,
        })
      }
      db.vault.push({ id: randomUUID(), amount: -paidNow,
        description: `Compra: ${p.name}`, date: iso(Y, M, now.getDate()) })
      withdrawn = paidNow
    }

    schedule.forEach((inst, idx) => {
      db.expenses.push({
        id: randomUUID(), category_id: p.category_id ?? 12, amount: inst.amount,
        description: p.installments > 1 ? `${p.name} (${idx + 1}/${p.installments})` : p.name,
        status: idx === 0 ? 'pago' : 'pendente', essential: false,
        priority: p.priority, due_day: null, date: inst.due, card_id: null,
      })
    })
    p.status = 'comprada'
    return json(res, 201, { created: schedule.length, vault_withdrawn: withdrawn })
  }
  if (seg[0] === 'purchase-plans' && seg[1] && req.method === 'PUT') {
    const p = db.plans.find((p) => p.id === seg[1])
    if (!p) return json(res, 404, { detail: 'Compra planejada não encontrada' })
    Object.assign(p, body, {
      amount: body.amount != null ? Number(body.amount) : p.amount,
      installments: body.installments != null ? Number(body.installments) : p.installments,
    })
    return json(res, 200, p)
  }
  if (seg[0] === 'purchase-plans' && seg[1] && req.method === 'DELETE') {
    db.plans = db.plans.filter((p) => p.id !== seg[1])
    return json(res, 204, {})
  }

  // ------------------------------------------------ cartões e faturas
  if (path === '/cards/invoices' && req.method === 'GET') {
    return json(res, 200, db.cards.filter((c) => c.active)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => cardInvoice(c, year, month)))
  }
  if (path === '/cards' && req.method === 'GET') {
    return json(res, 200, db.cards.filter((c) => c.active))
  }
  if (path === '/cards' && req.method === 'POST') {
    const c = {
      id: randomUUID(), name: body.name, closing_day: Number(body.closing_day),
      due_day: Number(body.due_day),
      card_limit: body.card_limit != null ? Number(body.card_limit) : null,
      active: true,
    }
    db.cards.push(c)
    return json(res, 201, c)
  }
  if (seg[0] === 'cards' && seg[1] && req.method === 'PUT') {
    const c = db.cards.find((c) => c.id === seg[1])
    if (!c) return json(res, 404, { detail: 'Cartão não encontrado' })
    Object.assign(c, body)
    return json(res, 200, c)
  }
  if (seg[0] === 'cards' && seg[1] && req.method === 'DELETE') {
    const c = db.cards.find((c) => c.id === seg[1])
    if (c) {
      if (db.expenses.some((e) => e.card_id === c.id)) c.active = false
      else db.cards = db.cards.filter((x) => x.id !== c.id)
    }
    return json(res, 204, {})
  }

  // ------------------------------------------------- importação de OFX
  if (path === '/imports/ofx/preview' && req.method === 'POST') {
    const content = extractUploadedFile(rawBuffer, req.headers['content-type'])
    if (!content) return json(res, 422, { detail: 'Arquivo vazio' })
    const statement = parseOfx(content)
    if (!statement.transactions.length) {
      return json(res, 422, {
        detail: 'Nenhuma transação encontrada. O arquivo é mesmo um OFX do banco?',
      })
    }
    const transactions = statement.transactions.slice(0, 500)
    const pending = transactions.filter((t) => !db.ofxImports.has(t.fitid))
    return json(res, 200, {
      account: statement.account, bank: statement.bank,
      start: statement.start, end: statement.end,
      total_found: statement.transactions.length,
      new_count: pending.length,
      duplicate_count: transactions.length - pending.length,
      ai_used: false,
      ai_message: 'Mock local sem IA de verdade — classificação por palavras-chave.',
      rows: transactions.map((t) => {
        const kind = t.amount > 0 ? 'renda' : 'gasto'
        const [categoryId, essential] = kind === 'gasto' ? guessCategory(t.memo) : [null, false]
        return {
          fitid: t.fitid, date: t.posted, amount: Math.abs(t.amount), memo: t.memo,
          trntype: t.trntype, kind, category_id: categoryId,
          description: t.memo.slice(0, 120), essential, priority: 'media',
          already_imported: db.ofxImports.has(t.fitid), ai_suggested: false,
        }
      }),
    })
  }
  if (path === '/imports/ofx/confirm' && req.method === 'POST') {
    const rows = body.rows ?? []
    if (!rows.length) return json(res, 422, { detail: 'Nenhuma linha selecionada' })
    let expenses = 0, incomes = 0, skipped = 0
    for (const r of rows) {
      if (db.ofxImports.has(r.fitid)) { skipped++; continue }
      db.ofxImports.add(r.fitid)
      const description = (r.description ?? '').trim().slice(0, 120) || null
      if (r.kind === 'renda') {
        db.incomes.push({ id: randomUUID(), type: 'extra', amount: Number(r.amount),
          description, date: r.date, recurring: false, recurring_day: null,
          recurring_until: null })
        incomes++
      } else {
        db.expenses.push({
          id: randomUUID(), category_id: r.category_id ?? 12, amount: Number(r.amount),
          description, status: 'pago', essential: Boolean(r.essential),
          priority: r.priority ?? 'media', due_day: null, date: r.date, card_id: null,
        })
        expenses++
      }
    }
    return json(res, 200, { expenses, incomes, skipped })
  }

  return json(res, 404, { detail: `Rota não implementada no mock: ${req.method} ${path}` })
})

seed()
server.listen(PORT, () => {
  console.log(`Mock da API em http://localhost:${PORT}`)
  console.log('Login: demo@financas.app / 123456')
})
