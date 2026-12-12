import type { PropertyDetail } from '@inmobiliaria/contracts'
import { Sparkles } from 'lucide-react'
import { m } from 'motion/react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { assistantClearanceRef } from '@/features/assistant/clearance'
import { staggerContainer, staggerItem } from '@/motion/presets'
import { MIN_IMAGES } from '../../completeness'
import { keepOwn, useAssistantMediaLimit } from '../assistant-media/selection'
import { ExtractDialog } from '../extract-dialog'
import { MediaManager } from '../media-manager'
import { ModerationNotice } from '../moderation-notice'
import { CompletenessRing } from '../property-bits'
import { BasicSection } from './basic-section'
import { ContactsSection } from './contacts-section'
import { FeaturesSection } from './features-section'
import { Section } from './form-section'
import { LocationSection } from './location-section'
import { PriceSection } from './price-section'
import { usePropertyForm } from './use-property-form'

/**
 * Formulario de propiedad (crear y editar). Validación con el contrato de la API, dinero con
 * separadores de miles (P-3), selector de propietario existente sin crear desde aquí (P-4),
 * fotos/videos con subida y orden, mapa para ubicar y extracción de datos con IA.
 */
export function PropertyForm({ property }: { property?: PropertyDetail }) {
  const {
    navigate,
    editing,
    form,
    isSubmitting,
    uploading,
    setUploading,
    extractOpen,
    setExtractOpen,
    watched,
    sale,
    rent,
    completeness,
    applyExtraction,
    onSubmit,
    busy,
    lat,
    lng,
    fillEmptyAddress,
  } = usePropertyForm(property)
  const { errors } = form.formState
  const assistantLimit = useAssistantMediaLimit()
  const strings = (v: unknown[] | undefined) =>
    (v ?? []).filter((x): x is string => typeof x === 'string')
  const images = strings(watched.images)
  const videos = strings(watched.videos)
  const selection = strings(watched.assistantMedia)
  // Lo que sale de la propiedad sale también de la selección para WhatsApp.
  const setMedia = (key: 'images' | 'videos', next: string[]) => {
    form.setValue(key, next, { shouldDirty: true })
    const kept = keepOwn(
      selection,
      key === 'images' ? next : images,
      key === 'videos' ? next : videos,
    )
    if (kept.length !== selection.length)
      form.setValue('assistantMedia', kept, { shouldDirty: true })
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <m.div
        variants={staggerContainer(0.05)}
        initial="hidden"
        animate="visible"
        className="grid content-start gap-6"
      >
        <ModerationNotice
          moderation={property?.moderation}
          media={property?.media}
          context="form"
        />
        <m.div
          variants={staggerItem}
          className="flex flex-col items-start justify-between gap-3 rounded-2xl border border-gold/40 bg-gradient-to-r from-gold/15 via-gold/5 to-transparent p-4 sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gold/25 text-gold-foreground dark:text-gold">
              <Sparkles className="size-5" aria-hidden="true" />
            </span>
            <div>
              <p className="font-semibold text-sm">¿Tienes la descripción del inmueble?</p>
              <p className="text-muted-foreground text-sm">
                Pégala y la IA completará precio, áreas, ubicación y amenidades.
              </p>
            </div>
          </div>
          <Button type="button" variant="gold" onClick={() => setExtractOpen(true)}>
            <Sparkles />
            Extraer datos con IA
          </Button>
        </m.div>

        <BasicSection form={form} editing={editing} completeness={completeness} />

        <PriceSection form={form} sale={sale} rent={rent} />

        <LocationSection
          form={form}
          lat={lat}
          lng={lng}
          precision={watched.locationPrecision ?? 'approximate'}
          city={typeof watched.city === 'string' ? watched.city : ''}
          state={typeof watched.state === 'string' ? watched.state : ''}
          fillEmptyAddress={fillEmptyAddress}
          seed={property?.id}
        />

        <FeaturesSection form={form} />

        <Section
          id="multimedia"
          title="Fotos y videos"
          description="Sube fotos y videos juntos; se optimizan solos. La primera foto es la portada. Marca «WhatsApp» en las que el Empleado IA puede enviar."
        >
          <MediaManager
            images={images}
            videos={videos}
            onImagesChange={(v) => setMedia('images', v)}
            onVideosChange={(v) => setMedia('videos', v)}
            initialMedia={property?.media}
            propertyId={property?.id}
            minRecommended={MIN_IMAGES}
            onBusyChange={setUploading}
            assistant={{
              title: typeof watched.title === 'string' ? watched.title : '',
              value: selection,
              onChange: (v) =>
                form.setValue('assistantMedia', v, { shouldDirty: true, shouldValidate: true }),
              limit: assistantLimit,
              error: errors.assistantMedia?.message,
            }}
          />
          {(errors.images?.message || errors.videos?.message) && (
            <p className="text-destructive text-xs" role="alert">
              {errors.images?.message ?? errors.videos?.message}
            </p>
          )}
        </Section>

        <ContactsSection form={form} ownerLabel={property?.owner?.name} />
      </m.div>

      <aside className="xl:sticky xl:top-20 xl:self-start">
        <Card
          ref={assistantClearanceRef}
          className="gap-4 max-xl:fixed max-xl:inset-x-0 max-xl:bottom-0 max-xl:z-30 max-xl:rounded-none max-xl:border-x-0 max-xl:border-b-0 max-xl:py-3 max-xl:shadow-xl"
        >
          <CardContent className="flex items-center gap-3 xl:grid xl:gap-4">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <CompletenessRing result={completeness} size={40} />
              <div className="min-w-0 text-sm">
                <p className="font-medium">
                  {completeness.complete ? 'Ficha completa' : `Ficha al ${completeness.percent}%`}
                </p>
                <p className="truncate text-muted-foreground text-xs">
                  {completeness.complete
                    ? 'Lista para publicar'
                    : `Falta: ${completeness.missing.join(', ')}`}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 gap-2 xl:grid">
              <Button type="submit" loading={isSubmitting} disabled={busy && !isSubmitting}>
                {editing ? 'Guardar cambios' : 'Crear propiedad'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="max-sm:hidden"
                onClick={() =>
                  void navigate(
                    property
                      ? { to: '/properties/$id', params: { id: property.id } }
                      : { to: '/properties' },
                  )
                }
              >
                Cancelar
              </Button>
            </div>
          </CardContent>
          {uploading && (
            <p className="px-5 text-muted-foreground text-xs max-xl:hidden" aria-live="polite">
              Esperando a que terminen las subidas…
            </p>
          )}
        </Card>
        <div className="h-20 xl:hidden" aria-hidden="true" />
      </aside>

      <ExtractDialog
        open={extractOpen}
        onOpenChange={setExtractOpen}
        onExtracted={applyExtraction}
      />
    </form>
  )
}
