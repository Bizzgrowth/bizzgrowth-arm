import type { DataImport, ImportMapping, ImportPreview } from '@inmobiliaria/contracts'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { ease } from '@/motion/presets'
import { importQuery } from '../api'
import { ENTITY_COPY } from '../search'
import { MappingStep } from './mapping-step'
import { ResultStep } from './result-step'
import { ReviewStep } from './review-step'
import { UploadStep } from './upload-step'
import { type WizardStep, WizardSteps } from './wizard-steps'

const route = getRouteApi('/_app/imports')

/**
 * Asistente de importación masiva en 4 pasos — 1) archivo (con plantillas), 2) columnas
 * (mapeo automático editable), 3) revisión (errores fila por fila, duplicados y, en leads, la
 * declaración de autorización), 4) importación en segundo plano y resultado.
 */
export function ImportsPage() {
  const { entity: urlEntity, id } = route.useSearch()
  const navigate = route.useNavigate()
  const query = useQuery({ ...importQuery(id ?? ''), enabled: Boolean(id) })
  const imp = id ? query.data : undefined
  const entity = imp?.entity ?? urlEntity
  const copy = ENTITY_COPY[entity]
  const [stage, setStage] = useState<'mapping' | 'review'>('mapping')
  const [mapping, setMapping] = useState<ImportMapping | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)

  // Al cambiar de importación, el mapeo parte del que guardó la API (automático o el último).
  const [current, setCurrent] = useState(id)
  if (current !== id) {
    setCurrent(id)
    setStage('mapping')
    setPreview(null)
    setMapping(null)
  }
  useEffect(() => {
    if (imp && mapping === null) setMapping(imp.mapping)
  }, [imp, mapping])

  const open = (next?: DataImport) =>
    void navigate({
      search: next ? { entity: next.entity, id: next.id } : { entity },
      replace: false,
      resetScroll: false,
    })

  const step: WizardStep = !id
    ? 'file'
    : imp?.status === 'uploaded'
      ? stage
      : imp
        ? 'result'
        : 'file'

  return (
    <div className="mx-auto grid w-full max-w-5xl grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        title={copy.title}
        description={`Carga muchos ${copy.noun} de una vez desde un archivo CSV o Excel. Revisa cada fila antes de importar.`}
        actions={
          <Button asChild variant="outline">
            <Link to={copy.listPath}>
              <ArrowLeft aria-hidden="true" />
              Volver a {copy.plural}
            </Link>
          </Button>
        }
      />
      <WizardSteps current={step} complete={imp?.status === 'completed'} />

      {id && query.isError ? (
        <Card className="py-0">
          <EmptyState
            icon={RefreshCw}
            title="No encontramos esta importación"
            description="Puede que la hayan cancelado o que no exista. Empieza con un archivo nuevo."
            actions={<Button onClick={() => open()}>Subir un archivo</Button>}
          />
        </Card>
      ) : id && !imp ? (
        <Skeleton className="h-80 w-full rounded-2xl" />
      ) : (
        <AnimatePresence mode="wait" initial={false}>
          <m.div
            key={step}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: ease.out }}
            className="grid grid-cols-[minmax(0,1fr)] gap-6"
          >
            {step === 'file' && <UploadStep entity={entity} onUploaded={open} onOpen={open} />}
            {step === 'mapping' && imp && mapping && (
              <MappingStep
                imp={imp}
                mapping={mapping}
                onChange={(next) => {
                  setMapping(next)
                  setPreview(null)
                }}
                onRestart={() => open()}
                onPreviewed={(p) => {
                  setPreview(p)
                  setStage('review')
                }}
              />
            )}
            {step === 'review' && imp && mapping && preview && (
              <ReviewStep
                imp={imp}
                mapping={mapping}
                preview={preview}
                onBack={() => setStage('mapping')}
              />
            )}
            {step === 'result' && imp && <ResultStep imp={imp} onRestart={() => open()} />}
          </m.div>
        </AnimatePresence>
      )}
    </div>
  )
}
