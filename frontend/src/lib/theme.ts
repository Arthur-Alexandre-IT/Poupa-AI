/** Tokens de cor para os gráficos Recharts.
 *
 * Retorna referências `var(--...)` em vez de valores computados: o CSS
 * resolve a cor no tema ativo (claro/escuro) e a troca de tema atualiza
 * os gráficos sem precisar de re-render — var() funciona em atributos
 * de apresentação SVG (fill/stroke) e em estilos inline.
 */
const v = (name: string) => `var(${name})`

export const theme = () => ({
  surface: v('--surface-1'),
  textPrimary: v('--text-primary'),
  textSecondary: v('--text-secondary'),
  textMuted: v('--text-muted'),
  grid: v('--grid'),
  good: v('--good'),
  critical: v('--critical'),
  // Ordem fixa dos slots categóricos — nunca ciclar nem reordenar
  series: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => v(`--series-${i}`)),
})
