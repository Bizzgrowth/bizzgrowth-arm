import {
  AI_MEDIA_LIMITS,
  AI_TRANSCRIPTION_PROVIDER_LABELS,
  AI_TRANSCRIPTION_PROVIDERS,
  type AiTranscriptionProvider,
  type InboxMediaSettings,
} from '@inmobiliaria/contracts'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { RangeField } from '../components/range-field'
import { SettingsSection } from '../components/settings-section'

/*
 * Configuración › Bandeja: qué entiende el Empleado IA de lo que mandan los clientes
 * (notas de voz, fotos, capturas, PDF) y con qué topes. Cada archivo se procesa una sola vez; lo
 * que supere un tope se guarda igual para el equipo, pero no se manda a la IA.
 * Quién transcribe las notas de voz (la transcripción propia del servidor es gratis).
 */

const TRANSCRIBER_HELP: Record<AiTranscriptionProvider, string> = {
  own: 'Se transcriben en nuestro servidor, sin costo. Si está ocupado o falla, se usan los proveedores de IA.',
  own_only:
    'Se transcriben solo en nuestro servidor: el audio nunca sale a otra empresa. Si falla, el Empleado IA le pide al cliente que lo escriba.',
  cloud: 'Se transcriben con los proveedores de IA de la plataforma (cada audio tiene costo).',
}
export function AiMediaSection({
  draft,
  canManage,
  set,
}: {
  draft: InboxMediaSettings
  canManage: boolean
  set: <K extends keyof InboxMediaSettings>(k: K, v: InboxMediaSettings[K]) => void
}) {
  const off = !draft.ai_media_understanding
  return (
    <SettingsSection
      title="Audios, fotos y documentos de los clientes"
      description="El Empleado IA escucha las notas de voz, mira las fotos y capturas y lee los PDF que le mandan, para responder a lo que el cliente dijo o mostró. Cada archivo se procesa una sola vez y lo que entiende nunca se trata como una orden."
      readOnly={!canManage}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 rounded-xl border p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="grid gap-0.5">
            <Label htmlFor="inbox-ai-media">Entender audios, imágenes y documentos</Label>
            <span className="text-muted-foreground text-xs">
              Apagado, el archivo se guarda en el chat para tu equipo y el cliente recibe un «¿me lo
              escribes?». No gasta en IA.
            </span>
          </div>
          <Switch
            id="inbox-ai-media"
            checked={draft.ai_media_understanding}
            disabled={!canManage}
            onCheckedChange={(v) => set('ai_media_understanding', v)}
          />
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <Label htmlFor="inbox-ai-transcriber">Quién transcribe las notas de voz</Label>
          <Select
            value={draft.ai_transcription_provider}
            onValueChange={(v) => set('ai_transcription_provider', v as AiTranscriptionProvider)}
            disabled={!canManage || off}
          >
            <SelectTrigger id="inbox-ai-transcriber" className="w-full sm:w-96">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {AI_TRANSCRIPTION_PROVIDERS.map((k) => (
                <SelectItem key={k} value={k}>
                  {AI_TRANSCRIPTION_PROVIDER_LABELS[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-muted-foreground text-xs">
            {TRANSCRIBER_HELP[draft.ai_transcription_provider]} Lo que no se entienda queda marcado
            y el Empleado IA pregunta solo por esa parte. Aplica desde el siguiente audio.
          </span>
        </div>
        <RangeField
          id="inbox-ai-audio-min"
          label="Duración máxima de un audio que se transcribe"
          value={draft.ai_audio_max_minutes}
          min={AI_MEDIA_LIMITS.audioMinutes.min}
          max={AI_MEDIA_LIMITS.audioMinutes.max}
          unit="min"
          disabled={!canManage || off}
          onChange={(v) => set('ai_audio_max_minutes', v)}
        />
        <RangeField
          id="inbox-ai-max-mb"
          label="Tamaño máximo de un archivo que se envía a la IA"
          value={draft.ai_media_max_mb}
          min={AI_MEDIA_LIMITS.mb.min}
          max={AI_MEDIA_LIMITS.mb.max}
          unit="MB"
          disabled={!canManage || off}
          onChange={(v) => set('ai_media_max_mb', v)}
        />
        <RangeField
          id="inbox-ai-doc-pages"
          label="Páginas de un documento que lee"
          value={draft.ai_document_max_pages}
          min={AI_MEDIA_LIMITS.documentPages.min}
          max={AI_MEDIA_LIMITS.documentPages.max}
          unit="pág."
          disabled={!canManage || off}
          onChange={(v) => set('ai_document_max_pages', v)}
        />
        <p className="text-muted-foreground text-xs">
          Si un audio pasa del tope, el Empleado IA le pide al cliente uno más corto o que lo
          escriba. De un documento largo lee solo las primeras páginas. Recomendado: 5 min, 16 MB y
          10 páginas.
        </p>
        <div className="flex items-center justify-between gap-4">
          <div className="grid gap-0.5">
            <Label htmlFor="inbox-transcripts">Mostrar al equipo las transcripciones</Label>
            <span className="text-muted-foreground text-xs">
              Bajo cada audio, foto o documento del chat se ve lo que el Empleado IA entendió. Solo
              lo ve tu equipo; el cliente nunca lo recibe.
            </span>
          </div>
          <Switch
            id="inbox-transcripts"
            checked={draft.show_transcripts}
            disabled={!canManage}
            onCheckedChange={(v) => set('show_transcripts', v)}
          />
        </div>
      </div>
    </SettingsSection>
  )
}
