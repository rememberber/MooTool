import {
  ExternalLink,
  GitFork,
  HeartHandshake,
  PackageOpen,
  Users
} from 'lucide-react'
import { openExternalPage, type ExternalPageId } from '../../platform/api/externalPages'
import { useToast } from '../../shared/ToastProvider'
import { useI18n } from '../../app/i18n'
import type { RuntimeInfo } from '../../platform/contracts/runtime'
import sponsorQrImage from '../../../../assets/material/wx-zanshang.jpg'
import brandLogo from '../../assets/brand/mootool-logo.png'

interface HomePageProps {
  runtimeInfo?: RuntimeInfo
}

const contributors = [
  { name: 'CassianFlorin', page: 'contributorCassianFlorin' },
  { name: 'felixcn', page: 'contributorFelixcn' },
  { name: 'felixnan168', page: 'contributorFelixnan168' },
  { name: 'Lyp', page: 'contributorLyp' },
  { name: 'sunsence', page: 'contributorSunsence' },
  { name: 'rememberber', page: 'contributorRememberber' }
] as const

export function HomePage({ runtimeInfo }: HomePageProps) {
  const { t } = useI18n()
  const showToast = useToast()
  function openPage(id: ExternalPageId): void {
    void openExternalPage(id).catch(() => showToast({ tone: 'error', message: t('app.home.openFailed') }))
  }

  return (
    <section className="home-page">
      <div className="home-content">
        <header className="home-hero">
          <button
            className="home-logo-button"
            type="button"
            aria-label={t('app.home.website')}
            onClick={() => openPage('home')}
          >
            <img className="brand-symbol brand-symbol--large" src={brandLogo} alt="" aria-hidden="true" draggable={false} />
          </button>

          <div className="home-identity">
            <button
              className="home-website"
              type="button"
              onClick={() => openPage('home')}
            >
              mootool.luoboduner.com <ExternalLink size={13} />
            </button>

            <div className="home-product-row">
              <h1>MooTool</h1>
              <span className="home-version">v{runtimeInfo?.version ?? '…'}</span>
            </div>

            <p className="home-tagline">{t('app.home.tagline')}</p>
            <p className="home-author">{t('app.home.author')}</p>
          </div>
        </header>

        <section className="home-section home-about-section">
          <h2>{t('app.home.about.title')}</h2>
          <div className="home-about-copy">
            <p>{t('app.home.about.line1')}</p>
            <p>{t('app.home.about.lineDaily')}</p>
            <p>{t('app.home.about.line2')}</p>
            <p>{t('app.home.about.line2Note')}</p>
            <p>{t('app.home.about.line3')}</p>
            <p>{t('app.home.about.line4')}</p>
            <p>{t('app.home.about.line5')}</p>
          </div>
        </section>

        <section className="home-section home-contributor-section">
          <h2><Users size={15} />{t('app.home.contributors.title')}</h2>
          <div className="home-contributors">
            {contributors.map((contributor) => (
              <button type="button" key={contributor.name} onClick={() => openPage(contributor.page)}>
                <span className="home-contributor-initial">{contributor.name.slice(0, 1).toUpperCase()}</span>
                {contributor.name}
              </button>
            ))}
          </div>
          <p className="home-contributor-thanks"><HeartHandshake size={15} />{t('app.home.contributors.thanks')}</p>
        </section>

        <section className="home-section home-sponsor-section">
          <h2>{t('app.home.sponsor.title')}</h2>
          <div className="home-sponsor-copy">
            <p>{t('app.home.sponsor.prompt')}</p>
            <img src={sponsorQrImage} alt={t('app.home.sponsor.tip')} title={t('app.home.sponsor.tip')} />
            <span>{t('app.home.sponsor.tip')}</span>
          </div>
        </section>

        <section className="home-section">
          <h2>{t('app.home.source.title')}</h2>
          <div className="home-link-list">
            <button type="button" onClick={() => openPage('github')}>
              <GitFork size={15} />GitHub<ExternalLink size={12} />
            </button>
            <button type="button" onClick={() => openPage('gitee')}>
              <PackageOpen size={15} />Gitee<ExternalLink size={12} />
            </button>
          </div>
        </section>

        <section className="home-section">
          <h2>{t('app.home.help.title')}</h2>
          <button className="home-inline-link" type="button" onClick={() => openPage('issues')}>
            {t('app.home.help.issue')} <ExternalLink size={12} />
          </button>
        </section>

        <section className="home-section">
          <h2>{t('app.home.otherWorks.title')}</h2>
          <div className="home-work-list">
            <button type="button" onClick={() => openPage('wePush')}>
              <span><strong>WePush</strong><small>{t('app.home.wePush.desc')}</small></span>
              <ExternalLink size={14} />
            </button>
            <button type="button" onClick={() => openPage('mooInfo')}>
              <span><strong>MooInfo</strong><small>{t('app.home.mooInfo.desc')}</small></span>
              <ExternalLink size={14} />
            </button>
          </div>
        </section>

      </div>
    </section>
  )
}
