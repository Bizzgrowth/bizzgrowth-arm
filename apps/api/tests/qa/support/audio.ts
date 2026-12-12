import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { QA } from './config'

/*
 * Notas de voz REALES para la campaña, sin versionar audio: en Windows se sintetizan con la
 * voz en español del sistema (System.Speech, proceso oculto) y quedan en `.cache/qa/audio/`
 * (ignorado por git). En otra máquina se pueden dejar ahí los WAV a mano; sin archivo, el escenario
 * se marca «no aplica».
 */

export const AUDIOS = {
  cliente:
    'Hola, buenas tardes. Quería saber cuánto vale el apartamento de tres habitaciones en Chía y si tiene parqueadero.',
  copiloto: 'Por favor dime cuántas citas tenemos esta semana y con quién.',
  // (A45): el cliente que SOLO manda audios y quiere agendar.
  agenda:
    'Hola, buenas. Quiero ir a ver el apartamento trescientos cinco de Reserva del Molino este sábado en la mañana. Me llamo Pedro Ramírez y mi cédula es ochenta millones ciento veintitrés mil cuatrocientos cincuenta y seis.',
  agendaSi: 'Perfecto, la primera hora que me ofreciste me sirve. Agéndamela por favor.',
} as const

export function audioWav(name: keyof typeof AUDIOS): Uint8Array | null {
  const dir = path.join(QA.outDir, 'audio')
  const file = path.join(dir, `${name}.wav`)
  if (!existsSync(file) && process.platform === 'win32') {
    mkdirSync(dir, { recursive: true })
    const texto = AUDIOS[name].replace(/'/g, "''")
    const destino = file.replace(/'/g, "''")
    const script = [
      'Add-Type -AssemblyName System.Speech',
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
      "$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'es-*' } | Select-Object -First 1",
      'if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }',
      `$s.SetOutputToWaveFile('${destino}')`,
      `$s.Speak('${texto}')`,
      '$s.Dispose()',
    ].join('; ')
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
    })
  }
  return existsSync(file) ? new Uint8Array(readFileSync(file)) : null
}
