import axe from 'axe-core'

/**
 * Pasa axe-core sobre un nodo y devuelve las violaciones de las reglas pedidas (por id). El
 * contraste y la maquetación no se evalúan en happy-dom: eso lo cubre la suite E2E con navegador.
 */
export async function axeViolations(root: Element, rules: string[]): Promise<string[]> {
  const result = await axe.run(root, {
    runOnly: { type: 'rule', values: rules },
  })
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`)
}
