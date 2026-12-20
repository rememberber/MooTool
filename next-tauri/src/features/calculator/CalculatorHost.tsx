import { useLocalizedMessages } from '../../app/localizedMessages'
import { ManagedToolHost } from '../toolWebview/ManagedToolHost'
import { CalculatorPage } from './CalculatorPage'
import { calculatorMessages } from './calculatorMessages'

export function CalculatorHost({ active }: { active: boolean }) {
  const { t } = useLocalizedMessages(calculatorMessages)
  return (
    <ManagedToolHost active={active} toolId="calculator" title={t('title')}>
      <CalculatorPage active={active} />
    </ManagedToolHost>
  )
}
