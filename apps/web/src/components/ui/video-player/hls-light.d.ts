// `hls.js/light` (sin subtítulos, audio alternativo ni DRM: lo que no usan los videos de las
// propiedades) no publica sus tipos: son los mismos del paquete completo.
declare module 'hls.js/light' {
  export * from 'hls.js'
  export { default } from 'hls.js'
}
