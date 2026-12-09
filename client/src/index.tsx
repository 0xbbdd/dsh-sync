

import { Component } from 'react'
import type { ErrorInfo, ReactElement, ReactNode } from 'react'
import { createTranslate, en, fallbackTranslate, NS, zh } from './i18n'
import type { Translate, Vars } from './i18n'
import { Page } from './ui/Page'


interface LocaleService {
  
  register(namespace: string, dictionaries: { zh: Record<string, string>; en: Record<string, string> }): unknown
  
  bind(namespace: string): (key: string, vars?: Vars) => string
}


interface SlotRegistration {
  name: 'settings.section'
  id: string
  order?: number
  label?: () => string
  locale: string
  inject: () => { t: Translate }
}


interface SectionProps {
  t?: Translate
}


interface SlotsService {
  inject(slot: string, register: () => unknown): void
  register(registration: SlotRegistration, component: (props: SectionProps) => ReactElement | null): unknown
}


interface ClientContext {
  effect(callback: () => unknown, label?: string): void
  locale: LocaleService
  slots: SlotsService
  theme: unknown
}


interface BoundaryProps {
  t: Translate
  children: ReactNode
}


interface BoundaryState {
  failed: boolean
}


class SectionBoundary extends Component<BoundaryProps, BoundaryState> {
  constructor(props: BoundaryProps) {
    super(props)
    this.state = { failed: false }
  }

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true }
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.warn('[dsh-configandplugin-sync] settings section crashed:', error, info.componentStack)
  }

  override render(): ReactNode {
    if (this.state.failed) {
      return (
        <p
          role="alert"
          style={{
            margin: 0,
            padding: '8px 12px',
            fontSize: 12,
            lineHeight: '18px',
            color: 'var(--dsw-alias-state-error-primary, #dc2626)',
            border: '1px solid var(--dsw-alias-state-error-primary, #dc2626)',
            borderRadius: 8,
          }}
        >
          {this.props.t('sectionCrash')}
        </p>
      )
    }
    return this.props.children
  }
}


export const name = '@alfredhuang211/dsh-configandplugin-sync'


export const inject = ['slots', 'locale', 'theme']


export function apply(ctx: ClientContext): void {
  let t: Translate
  try {
    
    
    ctx.effect(
      () => ctx.locale.register(NS, { zh, en }),
      'dsh-configandplugin-sync: locale dictionaries',
    )
    
    const bound = ctx.locale.bind(NS)
    t = createTranslate(bound)
  } catch (error) {
    
    
    console.warn(
      '[dsh-configandplugin-sync] locale service unavailable, using browser language:',
      error,
    )
    t = fallbackTranslate()
  }

  try {
    const Section = (props: SectionProps): ReactElement => {
      const translate = props.t ?? t
      return (
        <SectionBoundary t={translate}>
          <Page t={translate} />
        </SectionBoundary>
      )
    }

    
    
    ctx.slots.inject('settings.section', () =>
      ctx.slots.register(
        {
          name: 'settings.section',
          id: 'config-sync',
          order: 43,
          label: () => t('nav'),
          locale: NS,
          inject: () => ({ t }),
        },
        Section,
      ),
    )
  } catch (error) {
    
    
    console.warn(
      '[dsh-configandplugin-sync] settings section registration failed; the rest of Settings is unaffected:',
      error,
    )
  }
}
