import {
  CONSENT_TEXTS,
  LEGAL_COMPANY,
  LEGAL_COMPANY_FIELDS,
  LEGAL_CONFIG_EMPTY,
  LEGAL_DOCUMENTS,
  LEGAL_TEMPLATE_NOTE,
  legalCompanyMissing,
} from '@inmobiliaria/contracts/legal'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { type ReactElement, useState } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { ConsentField } from '../../../src/features/public/consent-field'
import { setLegalConfig } from '../../../src/features/public/legal-company'
import { NoticePage } from '../../../src/features/public/notice-page'
import { PrivacyPage } from '../../../src/features/public/privacy-page'
import { TermsPage } from '../../../src/features/public/terms-page'
import { TransmissionPage } from '../../../src/features/public/transmission-page'

/*
 * Documentos legales (versión, índice, datos del operador POR COMPLETAR visibles hasta que se
 * configuren) y casilla de autorización (no marcada, obligatoria y con el texto exacto). Sin los
 * formularios del portal: el aviso ya no los lista y los documentos no los prometen.
 */

const PAGES: [keyof typeof LEGAL_DOCUMENTS, () => ReactElement][] = [
  ['privacy', () => <PrivacyPage />],
  ['notice', () => <NoticePage />],
  ['terms', () => <TermsPage />],
  ['transmission', () => <TransmissionPage />],
]

describe('documentos legales', () => {
  beforeEach(() => act(() => setLegalConfig(LEGAL_CONFIG_EMPTY)))

  it.each(PAGES)(
    '%s: título, versión, índice con anclas y pie con los cuatro documentos',
    (key, page) => {
      render(page())
      const meta = LEGAL_DOCUMENTS[key]
      expect(screen.getByRole('heading', { level: 1, name: meta.title })).toBeTruthy()
      expect(screen.getByText(`Versión ${meta.version}`)).toBeTruthy()
      // Índice (escritorio y móvil): cada entrada apunta a una sección existente.
      const [toc] = screen.getAllByRole('navigation', { name: 'Índice del documento' })
      const anchors = within(toc as HTMLElement)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href') ?? '')
      expect(anchors.length).toBeGreaterThan(3)
      for (const href of anchors) expect(document.getElementById(href.slice(1))).toBeTruthy()
      const footer = screen.getByRole('navigation', { name: 'Documentos legales' })
      expect(
        within(footer)
          .getAllByRole('link')
          .map((a) => a.getAttribute('href')),
      ).toEqual(['/terms', '/privacy', '/aviso-de-privacidad', '/transmision-de-datos'])
    },
  )

  it('sin configuración, los datos del operador se ven como «Por completar», nunca inventados', () => {
    const { container } = render(<PrivacyPage />)
    const missing = legalCompanyMissing()
    expect(missing).toEqual([...LEGAL_COMPANY_FIELDS])
    for (const f of ['razonSocial', 'registro', 'domicilio', 'ciudad', 'correoDatos', 'telefono']) {
      expect(container.querySelectorAll(`[data-legal-missing="${f}"]`).length, f).toBeGreaterThan(0)
    }
    expect(container.textContent).not.toMatch(/BIZZGROWTH LLC|Miami/i)
  })

  it('con la configuración del operador, los textos nombran a su empresa y el aviso desaparece', async () => {
    const company = Object.fromEntries(
      LEGAL_COMPANY_FIELDS.map((f) => [f, `valor-${f}`]),
    ) as Record<(typeof LEGAL_COMPANY_FIELDS)[number], string>
    act(() => setLegalConfig({ company, reviewed: true }))
    const { container } = render(<TermsPage />)
    expect(container.textContent).toContain('valor-razonSocial')
    expect(container.textContent).toContain('valor-correoDatos')
    expect(container.querySelector('[data-legal-missing]')).toBeNull()
    expect(container.querySelector('[data-legal-admin-note]')).toBeNull()
  })

  it('nota para el administrador: plantilla sin revisar y datos por completar', () => {
    act(() => setLegalConfig({ company: LEGAL_COMPANY, reviewed: false }))
    const { container } = render(<NoticePage />)
    const note = container.querySelector('[data-legal-admin-note]')
    expect(note?.textContent).toContain(LEGAL_TEMPLATE_NOTE)
    expect(note?.textContent).toMatch(/Datos de la empresa por completar/)
    expect(note?.textContent).toContain('LEGAL_COMPANY_NAME')
  })

  it('la política trae plazos de ley y la calidad de encargada frente a las inmobiliarias', () => {
    render(<PrivacyPage />)
    expect(screen.getAllByText(/diez \(10\) días hábiles/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/quince \(15\) días hábiles/).length).toBeGreaterThan(0)
    expect(screen.getByText('Encargada')).toBeTruthy()
  })

  it('el aviso publica el texto exacto y la versión de cada autorización vigente', () => {
    render(<NoticePage />)
    for (const p of ['partner_request', 'panel_account'] as const) {
      expect(screen.getByText(CONSENT_TEXTS[p].text)).toBeTruthy()
      expect(screen.getByText(CONSENT_TEXTS[p].version)).toBeTruthy()
    }
    expect(screen.getByText(CONSENT_TEXTS.messaging_notice.version)).toBeTruthy()
    // Los formularios del portal se retiraron: sus textos ya no se ofrecen.
    for (const p of ['portal_interest', 'portal_visit', 'portal_contact'] as const) {
      expect(screen.queryByText(CONSENT_TEXTS[p].version)).toBeNull()
    }
  })

  it('términos: cláusulas de protección (revisión legal)', () => {
    const { container } = render(<TermsPage />)
    const t = container.textContent ?? ''
    for (const re of [
      /no es parte de la compraventa/,
      /orientativo e informativo/,
      /scraping/,
      /bloquear el número/,
      /mantendrá indemne/,
      /fuerza mayor/,
      /separabilidad/,
      /Ley 2300 de 2023/,
      /Ley 527 de 1999/,
      /quince \(15\) días calendario/,
    ])
      expect(t).toMatch(re)
    expect(t).not.toMatch(/borrador/i)
  })

  it('política y contrato: incidentes ante la SIC en 15 días hábiles y horarios de contacto', () => {
    const privacy = render(<PrivacyPage />).container.textContent ?? ''
    expect(privacy).toMatch(/quince \(15\) días hábiles siguientes a su detección/)
    expect(privacy).toMatch(/Circular Externa 002 de 2024/)
    expect(privacy).toMatch(/7:00 a\. m\. a 7:00 p\. m\./)
    const contract = render(<TransmissionPage />).container.textContent ?? ''
    expect(contract).toMatch(/quince \(15\) días hábiles siguientes a/)
  })

  it.each(PAGES)('%s: no promete formularios de contacto que ya no existen', (_key, page) => {
    const { container } = render(page())
    expect(container.textContent).not.toMatch(
      /Quiero que me contacten|Solicitar visita|Me interesa|Déjanos tus datos/,
    )
  })
})

function ConsentHarness() {
  const [checked, setChecked] = useState(false)
  const [missing, setMissing] = useState(false)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!checked) setMissing(true)
      }}
    >
      <ConsentField
        id="c"
        purpose="partner_request"
        checked={checked}
        onCheckedChange={(c) => {
          setChecked(c)
          if (c) setMissing(false)
        }}
        invalid={missing}
        errorId="c-error"
      />
      {missing && (
        <p id="c-error" role="alert">
          Falta la autorización
        </p>
      )}
      <button type="submit">Enviar</button>
    </form>
  )
}

describe('casilla de autorización', () => {
  it('viene sin marcar, con el texto exacto, y sin ella el formulario la marca inválida', async () => {
    render(<ConsentHarness />)
    const box = screen.getByRole('checkbox', { name: /Autorizo el tratamiento/ })
    expect(box.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText(CONSENT_TEXTS.partner_request.text)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(box.getAttribute('aria-invalid')).toBe('true')
  })

  it('al marcarla tras el aviso, el aviso desaparece', async () => {
    render(<ConsentHarness />)
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    const box = screen.getByRole('checkbox', { name: /Autorizo el tratamiento/ })
    await userEvent.click(box)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(box.getAttribute('aria-invalid')).toBeNull()
  })

  it('plegable en formularios públicos — solo la casilla, «Ver detalle» despliega el texto exacto', async () => {
    render(
      <ConsentField
        id="pl"
        purpose="partner_request"
        collapsible
        checked={false}
        onCheckedChange={() => {}}
      />,
    )
    const box = screen.getByRole('checkbox', {
      name: /Autorizo el tratamiento de mis datos personales/,
    })
    // Plegado: el texto completo sigue siendo la descripción accesible de la casilla.
    const text = screen.getByText(CONSENT_TEXTS.partner_request.text)
    expect(text.closest('[hidden]')).toBeTruthy()
    expect(box.getAttribute('aria-describedby')).toContain(text.id)
    const toggle = screen.getByRole('button', { name: 'Ver detalle' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await userEvent.click(toggle)
    expect(
      screen.getByRole('button', { name: 'Ocultar detalle' }).getAttribute('aria-expanded'),
    ).toBe('true')
    expect(text.closest('[hidden]')).toBeNull()
    expect(screen.getByRole('link', { name: /Política/ })).toBeTruthy()
  })
})
