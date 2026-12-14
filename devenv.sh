export NODE_OPTIONS=--use-system-ca NODE_USE_ENV_PROXY=1 ARCHIL_REGION=aws-us-east-1

export ARCHIL_GIT_URL=https://8080-agrhmvhs654tndddv7jdwnauhq.prod-aws-us-east-1-green.archil.app
export PATH="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/.hf-data/lfs/usr/bin:$PATH"
export NO_PROXY="${NO_PROXY:+$NO_PROXY,}127.0.0.1,localhost"
