import { spawn } from 'node:child_process'

const [, , , socket] = process.argv
spawn(process.env.AION_EAR_PROGRAM, ['play', socket, process.env.AION_EAR_SOUND], { stdio: 'inherit' }).on('exit', code => process.exit(code ?? 1))
