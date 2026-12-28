import path from 'node:path'
import { spawn } from 'node:child_process'
import { LIBRARY_DIR } from '../../../core/data.js'
import { HOME, exists } from '../../../core/files.js'
import { ENV_PATH, killTree } from '../../../core/platform.js'
import { badFiles } from './files.js'

export const DIR = path.join(LIBRARY_DIR, 'voice')
export const placeOf = name => path.join(DIR, name)

export const ENGINES = {
  en: {
    name: 'English', python: '3.12', env: 'env', script: 'english.py', packages: ['mlx-audio==0.6.13', 'soundfile'],
    imports: 'import numpy, soundfile, huggingface_hub, mlx.core\nfrom mlx_audio.tts.utils import load_model',
    models: {
      model: {
        folder: 'qwen', repo: 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit', revision: '41d3337e8b7f2843a75841595fc14e4b9a7a4b96',
        files: {
          'model.safetensors': [2393308931, 'b696f4bf45f54497b6de758981e76f1410bd68af05a657477dee466b0202df1a'],
          'speech_tokenizer/model.safetensors': [682293092, '836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258'],
          'config.json': [6058], 'generation_config.json': [245], 'merges.txt': [1671839], 'model.safetensors.index.json': [71786], 'preprocessor_config.json': [127], 'tokenizer_config.json': [7344], 'vocab.json': [2776833],
          'speech_tokenizer/config.json': [2336], 'speech_tokenizer/configuration.json': [76], 'speech_tokenizer/preprocessor_config.json': [234]
        }
      }
    }
  },
  bn: {
    name: 'Bangla', python: '3.11', env: 'bangla-env', script: 'bangla.py', packages: ['parler-tts @ git+https://github.com/huggingface/parler-tts.git@d108732cd57788ec86bc857d99a6cabd66663d68', 'torch==2.8.0', 'torchaudio==2.8.0', 'sentencepiece==0.2.0', 'soundfile'],
    imports: 'import soundfile, torch, huggingface_hub\nfrom sentencepiece import sentencepiece_model_pb2\nfrom parler_tts import ParlerTTSForConditionalGeneration\nfrom transformers import AutoTokenizer',
    models: {
      model: {
        folder: 'parler', repo: 'ai4bharat/indic-parler-tts', revision: '660bc53c64ae83150613264111708a0465211237',
        files: {
          'model.safetensors': [3751321772, 'c68daecb60f80c8f1faf0a6d2e6ddd6de8e224fb19750f3e9a33bca43c552c90'],
          'tokenizer.model': [1795391, 'bc8fa773221597d09cfadb23a2b1bd717488a0481505469ea56d42cb044de9b5'],
          'config.json': [7338], 'generation_config.json': [223], 'preprocessor_config.json': [206], 'special_tokens_map.json': [552], 'tokenizer.json': [10272460], 'tokenizer_config.json': [990]
        }
      },
      styles: {
        folder: 'flan-words', repo: 'google/flan-t5-large', revision: '0613663d0d48ea86ba8cb3d7a44f0f65dc596a2a',
        files: {
          'spiece.model': [791656, 'd60acb128cf7b7f2536e8f38a5b18a05535c9e14c7a355904270e15b0945ea86'],
          'config.json': [662], 'generation_config.json': [147], 'special_tokens_map.json': [2201], 'tokenizer.json': [2424064], 'tokenizer_config.json': [2539]
        }
      }
    }
  }
}

ENGINES.me = {
  ...ENGINES.en, id: 'own', name: 'Own voice', script: 'me.py',
  models: {
    model: {
      folder: 'zonos', repo: 'mlx-community/ZONOS3-Mini', revision: 'c3b1320037be83fdbe57586bd6678573de1789f4',
      files: {
        'model.safetensors': [909979244, '43c056e279153165c91ba691f030d2034bcbb23a760039e6f121fe409245ec66'],
        'codec/model.safetensors': [452335255, '1848f4160413d75f7e01bf2919bf23671f97fc0d2fb397c575a0a1ce18a2e9b6'],
        'speaker_encoder/model.safetensors': [45423622, '81e16f0ff71e7305bb43437cc83a2eb8508638901ad30d3da0d7be89ac410deb'],
        'speaker_encoder/frontend.npz': [388670, '523924d33714caf18dbcb5b5a2c2cf9f46afcdfc2889675a726363bde7715a5b'],
        'config.json': [30333], 'tokenizer.json': [559287], 'voices.json': [1290], 'codec/config.json': [33751], 'speaker_encoder/config.json': [123071]
      }
    }
  }
}

export const pythonOf = engine => placeOf(`${engine.env}/bin/python`)

export async function isReady(language) {
  const engine = ENGINES[language]
  if (!exists(pythonOf(engine))) return false
  const bad = await Promise.all(Object.values(engine.models).map(({ folder, files }) => badFiles(placeOf(folder), files)))
  return !bad.flat().length
}

export function start(bin, args, { input = '', offline = false, until }) {
  return new Promise((resolve, reject) => {
    const env = { HOME, PATH: ENV_PATH, LANG: 'en_US.UTF-8', NONINTERACTIVE: '1', PYTHONDONTWRITEBYTECODE: '1', HF_HUB_DISABLE_TELEMETRY: '1', HF_HUB_DISABLE_XET: '1', PYTORCH_ENABLE_MPS_FALLBACK: '1', ...(offline ? { HF_HUB_OFFLINE: '1' } : {}) }
    const child = spawn(bin, args, { cwd: exists(DIR) ? DIR : HOME, detached: true, stdio: ['pipe', 'ignore', 'pipe'], env })
    let errors = ''
    let isLate = false
    const timer = setTimeout(() => {
      isLate = true
      killTree(child.pid, 'SIGKILL')
    }, Math.max(1, until - Date.now()))
    child.stderr.setEncoding('utf8').on('data', chunk => (errors = (errors + chunk).slice(-4000)))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    child.on('error', reject)
    child.on('close', code => {
      clearTimeout(timer)
      if (isLate) reject(new Error('This takes too long for one call. Run the same call again, it goes on where it stopped'))
      else if (code) reject(new Error(errors.trim().slice(-500) || `Ended with ${code}`))
      else resolve()
    })
  })
}
