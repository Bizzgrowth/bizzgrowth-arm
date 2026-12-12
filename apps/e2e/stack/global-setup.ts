import { stackUp } from './stack'

export default async function globalSetup() {
  if (process.env.E2E_EXTERNAL_STACK === '1') return
  await stackUp()
}
