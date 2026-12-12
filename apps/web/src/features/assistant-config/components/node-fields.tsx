import { type AssistantNodeId, FIXED_ESCALATION_REASONS } from '@inmobiliaria/contracts'
import { Link } from '@tanstack/react-router'
import { ExternalLink, Sparkles } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { Button } from '@/components/ui/button'
import { FIELD_HELP } from '../copy'
import { BooleanField, EnumField, IntField, TextField } from '../fields/basic-fields'
import type { FieldProps } from '../fields/field-frame'
import {
  EnumListField,
  ObjectListField,
  QuestionsField,
  TextListField,
} from '../fields/list-fields'
import { type NodeField, nodeFields } from '../schema-fields'
import type { useNodeForm } from '../use-node-form'
import { KnowledgeSearchTest } from './knowledge-search-test'

const GenerateInstructionsDialog = lazy(() => import('./generate-instructions-dialog'))

/** Opciones fijas (con candado) de cada campo de lista. */
const LOCKED: Record<string, readonly string[]> = {
  reasons: FIXED_ESCALATION_REASONS,
  required_data: ['full_name'],
}

type Form = ReturnType<typeof useNodeForm>

/** Control de un campo según su tipo en el esquema (generado, salvo las preguntas). */
function FieldControl({ field, props: p }: { field: NodeField; props: FieldProps<unknown> }) {
  if (field.name === 'questions') {
    return <QuestionsField {...(p as FieldProps<Parameters<typeof QuestionsField>[0]['value']>)} />
  }
  switch (field.spec.kind) {
    case 'boolean':
      return <BooleanField {...(p as FieldProps<boolean>)} />
    case 'enum':
      return <EnumField {...(p as FieldProps<string>)} />
    case 'int':
      return <IntField {...(p as FieldProps<number>)} />
    case 'text':
      return <TextField {...(p as FieldProps<string | null>)} />
    case 'enum-list':
      return <EnumListField {...(p as FieldProps<string[]>)} />
    case 'text-list':
      return <TextListField {...(p as FieldProps<string[]>)} />
    case 'object-list':
      return <ObjectListField {...(p as FieldProps<Record<string, unknown>[]>)} />
  }
}

/** Datos de la empresa que NO se versionan: se editan en su propia pantalla. */
function DataLink({ node }: { node: AssistantNodeId }) {
  if (node !== 'hours' && node !== 'knowledge') return null
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-muted/50 px-3 py-2.5 text-muted-foreground text-xs">
      {node === 'hours'
        ? 'El horario del equipo se edita en Configuración › General.'
        : 'Qué documentos lee el Empleado IA se elige en la pestaña Conocimiento de este módulo.'}
      {node === 'hours' ? (
        <Link to="/settings" search={{ tab: 'general' }} className={LINK}>
          Abrir <ExternalLink className="size-3" aria-hidden="true" />
        </Link>
      ) : (
        <Link to="/empleado-ia" search={{ tab: 'knowledge' }} className={LINK}>
          Abrir <ExternalLink className="size-3" aria-hidden="true" />
        </Link>
      )}
    </p>
  )
}

const LINK =
  'inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline'

/** Todos los campos del nodo, en el orden del esquema, con su ayuda en lenguaje simple. */
export function NodeFields({
  node,
  form,
  disabled,
}: {
  node: AssistantNodeId
  form: Form
  disabled: boolean
}) {
  const [generateOpen, setGenerateOpen] = useState(false)
  const help = FIELD_HELP[node] as Record<string, string>
  return (
    <div className="grid gap-5">
      <DataLink node={node} />
      {nodeFields(node).map((field) => {
        const props: FieldProps<unknown> = {
          field,
          value: form.values[field.name],
          onChange: (v) => form.setField(field.name, v),
          help: help[field.name],
          error: form.errorAt(field.name),
          errorAt: (sub) => form.errorAt(`${field.name}.${sub}`),
          disabled,
          locked: LOCKED[field.name],
        }
        return (
          <div key={field.name} className="grid gap-2" data-field={field.name}>
            <FieldControl field={field} props={props} />
            {field.name === 'extra_instructions' && !disabled && (
              <Button
                type="button"
                variant="gold"
                size="sm"
                className="w-fit"
                onClick={() => setGenerateOpen(true)}
              >
                <Sparkles />
                Escribirlas con IA
              </Button>
            )}
          </div>
        )
      })}
      {node === 'knowledge' && <KnowledgeSearchTest compact />}
      {generateOpen && (
        <Suspense fallback={null}>
          <GenerateInstructionsDialog
            open={generateOpen}
            onOpenChange={setGenerateOpen}
            onUse={(text) => form.setField('extra_instructions', text)}
          />
        </Suspense>
      )}
    </div>
  )
}
