/** Cliente HTTP: injeta o JWT e tipa as respostas da API. */

const BASE = '/api'

export interface CategoryBreakdown {
  category: string
  icon: string
  total: number
}

export interface MonthSummary {
  year: number
  month: number
  total_income: number
  total_expenses: number
  balance: number
  total_saved: number
  goal_amount: number
  goal_percent: number
  goal_reached: boolean
  expense_ratio: number
  spending_cap: number
  cap_used_percent: number
  survival_total: number
  by_category: CategoryBreakdown[]
}

export interface Category {
  id: number
  name: string
  icon: string
  is_global: boolean
}

export interface BudgetItem {
  category_id: number
  name: string
  icon: string
  monthly_limit: number
  spent: number
  percent: number
}

export interface AISettings {
  connected: boolean
  provider: 'anthropic' | 'gemini' | 'openai' | null
  model: string | null
  api_key_hint: string | null
  system_prompt: string
  default_system_prompt: string
  default_models: Record<string, string>
}

export interface AIChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface BillInstance {
  id: string
  name: string
  amount: number
  category_id: number | null
  recurring: boolean
  recurring_until: string | null   // último mês (inclusive), ISO date
  essential: boolean
  priority: Priority
  due: string   // ISO date
  paid: boolean
}

export interface BillCreate {
  name: string
  amount: number
  category_id: number | null
  recurring: boolean
  recurring_until: string | null
  essential: boolean
  priority: Priority
  due_day: number | null
  due_date: string | null
}

export interface SavingsPoint {
  year: number
  month: number
  saved_in_month: number
  accumulated: number
  balance: number
  income: number
  expenses: number
}

export type PlanStatus = 'planejada' | 'comprada' | 'descartada'
/** Semáforo do mês: ok = cabe e bate a meta · meta = cabe mas fura a meta ·
 *  cofre = precisa da reserva · critico = invade o essencial. */
export type Verdict = 'ok' | 'meta' | 'cofre' | 'critico'

export interface PurchasePlan {
  id: string
  name: string
  amount: number
  category_id: number | null
  target_date: string     // ISO date — quando pretendo comprar
  installments: number    // 1 = à vista
  priority: Priority
  use_vault: boolean
  notes: string | null
  status: PlanStatus
}

export interface PlanInstallment {
  plan_id: string
  name: string
  amount: number
  installment: number
  installments: number
  priority: Priority
}

export interface PlanMonthImpact {
  year: number
  month: number
  income: number
  projected_income: boolean
  committed: number
  projected_expenses: boolean
  survival: number
  planned: number
  free_before: number
  free_after: number
  goal_amount: number
  hits_survival: boolean
  vault_needed: number
  vault_after: number
  verdict: Verdict
  items: PlanInstallment[]
}

export interface PlanVerdict {
  plan_id: string
  verdict: Verdict
  installment_amount: number
  monthly_saving: number
  months_until: number
  suggested_month: string | null
}

export interface PurchaseImpact {
  vault_balance: number
  baseline_income: number
  baseline_expenses: number
  total_planned: number
  months: PlanMonthImpact[]
  plans: PlanVerdict[]
}

export type TransactionKind = 'gasto' | 'renda'

export interface OfxPreviewRow {
  fitid: string
  date: string
  amount: number          // sempre positivo — o sinal virou `kind`
  memo: string            // texto cru do banco
  trntype: string
  kind: TransactionKind
  category_id: number | null
  description: string
  essential: boolean
  priority: Priority
  already_imported: boolean
  ai_suggested: boolean
}

export interface OfxPreview {
  account: string | null
  bank: string | null
  start: string | null
  end: string | null
  total_found: number
  new_count: number
  duplicate_count: number
  ai_used: boolean
  ai_message: string | null
  rows: OfxPreviewRow[]
}

export interface OfxConfirmResult {
  expenses: number
  incomes: number
  skipped: number
}

export interface User {
  id: string
  name: string
  email: string
  telegram_linked: boolean
}

export type Priority = 'alta' | 'media' | 'baixa'

export interface Expense {
  id: string
  category_id: number
  amount: number
  description: string | null
  status: 'pago' | 'pendente'
  essential: boolean
  priority: Priority
  due_day: number | null
  date: string
  card_id: string | null      // pago no cartão? null = dinheiro/débito/pix
}

export interface CreditCard {
  id: string
  name: string
  closing_day: number
  due_day: number
  card_limit: number | null
  active: boolean
}

export interface InvoiceExpense {
  id: string
  date: string
  amount: number
  description: string | null
  category_id: number
}

export interface CardInvoice {
  card_id: string
  card_name: string
  closing: string           // quando a fatura fechou
  due: string               // quando vence
  period_start: string      // fechamento anterior (exclusivo)
  total: number
  card_limit: number | null
  limit_used_percent: number | null
  expenses: InvoiceExpense[]
}

export interface Income {
  id: string
  type: 'fixa' | 'extra'
  amount: number
  description: string | null
  date: string              // já resolvida para o mês consultado
  recurring: boolean        // molde que vale em vários meses
  recurring_day: number | null
  recurring_until: string | null
}

export type VaultKind = 'deposito' | 'saque'

export interface VaultMovement {
  id: string
  amount: number            // com sinal: negativo = saque
  description: string | null
  date: string
}

export interface VaultBalance {
  balance: number
  deposited: number
  withdrawn: number
  movements: VaultMovement[]
}

function token(): string | null {
  return localStorage.getItem('token')
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token() ? { Authorization: `Bearer ${token()}` } : {}),
      ...options.headers,
    },
  })
  if (res.status === 401) {
    localStorage.removeItem('token')
    window.location.href = '/login'
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body.detail ?? `Erro ${res.status}`)
  }
  return res.json() as Promise<T>
}

export const api = {
  async login(email: string, password: string): Promise<void> {
    // OAuth2PasswordRequestForm espera form-urlencoded com username/password
    const body = new URLSearchParams({ username: email, password })
    const res = await fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    })
    if (!res.ok) throw new Error('E-mail ou senha incorretos')
    const data = await res.json()
    localStorage.setItem('token', data.access_token)
  },

  register: (name: string, email: string, password: string) =>
    request<User>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    }),

  me: () => request<User>('/auth/me'),

  updateProfile: (data: { name?: string; email?: string; password?: string }) =>
    request<User>('/auth/profile', { method: 'PUT', body: JSON.stringify(data) }),

  telegramLinkCode: () =>
    request<{ code: string; instructions: string }>('/auth/telegram-link', { method: 'POST' }),

  summary: (year: number, month: number) =>
    request<MonthSummary>(`/dashboard/summary?year=${year}&month=${month}`),

  savingsEvolution: (year: number) =>
    request<SavingsPoint[]>(`/dashboard/savings-evolution?year=${year}`),

  categories: () => request<Category[]>('/categories'),

  createCategory: (data: { name: string; icon: string }) =>
    request<Category>('/categories', { method: 'POST', body: JSON.stringify(data) }),

  deleteCategory: async (id: number) => {
    const res = await fetch(`${BASE}/categories/${id}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token()}` },
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new Error(body.detail ?? `Erro ${res.status}`)
    }
  },

  budgets: (year: number, month: number) =>
    request<BudgetItem[]>(`/budgets?year=${year}&month=${month}`),

  upsertBudget: (category_id: number, monthly_limit: number | null) =>
    request<unknown>('/budgets', {
      method: 'PUT', body: JSON.stringify({ category_id, monthly_limit }),
    }),

  aiSettings: () => request<AISettings>('/ai/settings'),

  updateAISettings: (data: {
    provider: string; api_key?: string | null
    model?: string | null; system_prompt?: string | null
  }) => request<AISettings>('/ai/settings', { method: 'PUT', body: JSON.stringify(data) }),

  disconnectAI: async () => {
    await fetch(`${BASE}/ai/settings`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token()}` },
    })
  },

  aiAnalyze: () => request<{ reply: string }>('/ai/analyze', { method: 'POST' }),

  aiChat: (messages: AIChatMessage[]) =>
    request<{ reply: string }>('/ai/chat', {
      method: 'POST', body: JSON.stringify({ messages }),
    }),

  expenses: (year: number, month: number) =>
    request<Expense[]>(`/expenses?year=${year}&month=${month}`),

  createExpense: (data: {
    category_id: number; amount: number; description?: string
    status?: string; essential?: boolean; priority?: Priority; date?: string
    card_id?: string | null
  }) => request<Expense>('/expenses', { method: 'POST', body: JSON.stringify(data) }),

  updateExpense: (id: string, data: Partial<{
    category_id: number; amount: number; description: string
    status: string; essential: boolean; priority: Priority; date: string
    card_id: string | null
  }>) => request<Expense>(`/expenses/${id}`, { method: 'PUT', body: JSON.stringify(data) }),

  bulkCreateExpenses: (rows: Array<{
    category_id: number; amount: number; description?: string
    status?: string; essential?: boolean; priority?: Priority; date?: string
    card_id?: string | null
  }>) => request<{ created: number }>('/expenses/bulk', {
    method: 'POST', body: JSON.stringify(rows),
  }),

  bulkCreateIncomes: (rows: Array<{
    type: string; amount: number; description?: string; date?: string
  }>) => request<{ created: number }>('/incomes/bulk', {
    method: 'POST', body: JSON.stringify(rows),
  }),

  updateIncome: (id: string, data: Partial<{
    type: string; amount: number; description: string; date: string
    recurring: boolean; recurring_day: number | null; recurring_until: string | null
  }>) => request<Income>(`/incomes/${id}`, { method: 'PUT', body: JSON.stringify(data) }),

  updateBill: (id: string, data: Partial<BillCreate>) =>
    request<unknown>(`/bills/${id}`, { method: 'PUT', body: JSON.stringify(data) }),

  unpayBill: async (id: string) => {
    await fetch(`${BASE}/bills/${id}/pay`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token()}` },
    })
  },

  deleteExpense: (id: string) =>
    fetch(`${BASE}/expenses/${id}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token()}` },
    }),

  incomes: (year: number, month: number) =>
    request<Income[]>(`/incomes?year=${year}&month=${month}`),

  createIncome: (data: {
    type: string; amount: number; description?: string; date?: string
    recurring?: boolean; recurring_day?: number | null; recurring_until?: string | null
  }) => request<Income>('/incomes', { method: 'POST', body: JSON.stringify(data) }),

  deleteIncome: (id: string) =>
    fetch(`${BASE}/incomes/${id}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token()}` },
    }),

  createVaultDeposit: (data: {
    amount: number; kind?: VaultKind; description?: string; date?: string
  }) => request<{ id: string }>('/vault', { method: 'POST', body: JSON.stringify(data) }),

  vault: () => request<VaultBalance>('/vault'),

  deleteVaultMovement: async (id: string): Promise<void> => {
    const res = await fetch(`${BASE}/vault/${id}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token()}` },
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new Error(body.detail ?? `Erro ${res.status}`)
    }
  },

  upsertGoal: (data: { year: number; month: number; target_percent: number }) =>
    request<unknown>('/dashboard/goal', { method: 'PUT', body: JSON.stringify(data) }),

  bills: (year: number, month: number) =>
    request<BillInstance[]>(`/bills?year=${year}&month=${month}`),

  createBill: (bill: BillCreate) =>
    request<{ id: string }>('/bills', { method: 'POST', body: JSON.stringify(bill) }),

  payBill: (id: string) =>
    request<{ expense_id: string }>(`/bills/${id}/pay`, { method: 'POST' }),

  deleteBill: async (id: string): Promise<void> => {
    await fetch(`${BASE}/bills/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token()}` },
    })
  },

  purchasePlans: () => request<PurchasePlan[]>('/purchase-plans'),

  purchaseImpact: () => request<PurchaseImpact>('/purchase-plans/impact'),

  createPurchasePlan: (data: {
    name: string; amount: number; category_id: number | null
    target_date: string; installments: number; priority: Priority
    use_vault: boolean; notes?: string | null
  }) => request<PurchasePlan>('/purchase-plans', {
    method: 'POST', body: JSON.stringify(data),
  }),

  updatePurchasePlan: (id: string, data: Partial<{
    name: string; amount: number; category_id: number | null
    target_date: string; installments: number; priority: Priority
    use_vault: boolean; notes: string | null; status: PlanStatus
  }>) => request<PurchasePlan>(`/purchase-plans/${id}`, {
    method: 'PUT', body: JSON.stringify(data),
  }),

  buyPurchasePlan: (id: string, fromVault?: boolean) =>
    request<{ created: number; vault_withdrawn: number }>(
      `/purchase-plans/${id}/buy`,
      { method: 'POST', body: JSON.stringify({ from_vault: fromVault ?? null }) },
    ),

  deletePurchasePlan: async (id: string): Promise<void> => {
    const res = await fetch(`${BASE}/purchase-plans/${id}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token()}` },
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new Error(body.detail ?? `Erro ${res.status}`)
    }
  },

  /** Etapa 1: manda o arquivo e recebe a prévia classificada (não grava nada). */
  previewOfx: async (file: File): Promise<OfxPreview> => {
    const form = new FormData()
    form.append('file', file)
    // Sem Content-Type manual: o browser precisa gerar o boundary do multipart
    const res = await fetch(`${BASE}/imports/ofx/preview`, {
      method: 'POST',
      headers: { ...(token() ? { Authorization: `Bearer ${token()}` } : {}) },
      body: form,
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new Error(body.detail ?? `Erro ${res.status}`)
    }
    return res.json() as Promise<OfxPreview>
  },

  /** Etapa 2: grava as linhas aprovadas (já com as edições da tela). */
  confirmOfx: (rows: Array<{
    fitid: string; date: string; amount: number; kind: TransactionKind
    category_id: number | null; description: string
    essential: boolean; priority: Priority
  }>) => request<OfxConfirmResult>('/imports/ofx/confirm', {
    method: 'POST', body: JSON.stringify({ rows }),
  }),

  /** Sempre responde a mesma coisa, exista o e-mail ou não. */
  forgotPassword: (email: string) =>
    request<{ message: string }>('/auth/forgot-password', {
      method: 'POST', body: JSON.stringify({ email }),
    }),

  resetPassword: (token: string, password: string) =>
    request<{ message: string }>('/auth/reset-password', {
      method: 'POST', body: JSON.stringify({ token, password }),
    }),

  cards: () => request<CreditCard[]>('/cards'),

  cardInvoices: (year: number, month: number) =>
    request<CardInvoice[]>(`/cards/invoices?year=${year}&month=${month}`),

  createCard: (data: {
    name: string; closing_day: number; due_day: number; card_limit?: number | null
  }) => request<CreditCard>('/cards', { method: 'POST', body: JSON.stringify(data) }),

  updateCard: (id: string, data: Partial<{
    name: string; closing_day: number; due_day: number
    card_limit: number | null; active: boolean
  }>) => request<CreditCard>(`/cards/${id}`, { method: 'PUT', body: JSON.stringify(data) }),

  deleteCard: async (id: string): Promise<void> => {
    const res = await fetch(`${BASE}/cards/${id}`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${token()}` },
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new Error(body.detail ?? `Erro ${res.status}`)
    }
  },

  logout(): void {
    localStorage.removeItem('token')
  },
}

export const brl = (v: number) =>
  v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export const MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
                       'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
