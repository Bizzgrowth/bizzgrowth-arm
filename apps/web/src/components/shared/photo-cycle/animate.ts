/**
 * `el.animate()` (Web Animations, en el compositor si es transform/opacity) o null si el entorno
 * no lo tiene. Cancelar rechaza `finished`: se marca como atendida para no ensuciar la consola.
 */
export function animate(
  el: Element,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
): Animation | null {
  if (typeof el.animate !== 'function') return null
  const anim = el.animate(keyframes, options)
  anim.finished?.catch(() => {})
  return anim
}
