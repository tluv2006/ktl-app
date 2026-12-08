# Turns on "Sign in with Discord" and redeploys the site.
# Usage:  .\infra\deploy-discord.ps1 -BudgetEmail you@example.com -DomainPrefix ktl-alaska-2026
# You will be asked for the Discord Client ID and Client Secret (the secret is typed hidden, never saved to disk).
param(
  [Parameter(Mandatory)][string]$BudgetEmail,
  [Parameter(Mandatory)][string]$DomainPrefix,
  [string]$Profile = 'gridconnect-sso',
  [string]$Region = 'us-east-1',
  [string]$Stack = 'ktl-app'
)
$ErrorActionPreference = 'Stop'
$ErrorActionPreference = 'Continue'
aws sts get-caller-identity --profile $Profile *> $null; $loggedIn = $LASTEXITCODE -eq 0
$ErrorActionPreference = 'Stop'
if (-not $loggedIn) { aws sso login --profile $Profile }
$acct = aws sts get-caller-identity --profile $Profile --query Account --output text
$clientId = Read-Host 'Discord Client ID'
$sec = Read-Host 'Discord Client Secret' -AsSecureString
$clientSecret = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
$bridgeSecret = -join ((48..57) + (97..122) | Get-Random -Count 40 | ForEach-Object { [char]$_ })

# package the bridge Lambda
$art = "ktl-artifacts-$acct"
$ErrorActionPreference = 'Continue'
aws s3api head-bucket --bucket $art --profile $Profile *> $null; $bucketExists = $LASTEXITCODE -eq 0
$ErrorActionPreference = 'Stop'
if (-not $bucketExists) { aws s3 mb "s3://$art" --profile $Profile --region $Region }
$zip = Join-Path $env:TEMP 'ktl-bridge.zip'; if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive -Path bridge\index.js -DestinationPath $zip
$key = "bridge-$((Get-FileHash $zip).Hash.Substring(0,12)).zip"
aws s3 cp $zip "s3://$art/$key" --profile $Profile --region $Region | Out-Null

aws cloudformation deploy --profile $Profile --region $Region --stack-name $Stack `
  --template-file infra/template.yaml --capabilities CAPABILITY_IAM `
  --parameter-overrides BudgetEmail=$BudgetEmail CognitoDomainPrefix=$DomainPrefix EnableDiscord=true `
  DiscordClientId=$clientId DiscordClientSecret=$clientSecret BridgeClientSecret=$bridgeSecret BridgeCodeBucket=$art BridgeCodeKey=$key
if ($LASTEXITCODE -ne 0) { throw 'Deploy failed' }

function Out($k) { aws cloudformation describe-stacks --profile $Profile --region $Region --stack-name $Stack --query "Stacks[0].Outputs[?OutputKey=='$k'].OutputValue" --output text }
$cfg = @{ apiUrl = Out 'ApiUrl'; userPoolId = Out 'UserPoolId'; clientId = Out 'UserPoolClientId'; hostedUi = Out 'HostedUiDomain'; region = $Region; discord = $true } | ConvertTo-Json
$cfg | Set-Content -Encoding utf8 public/config.json
npm run build
aws s3 sync dist "s3://$(Out 'SiteBucketName')" --delete --profile $Profile --region $Region | Out-Null
aws cloudfront create-invalidation --distribution-id (Out 'DistributionId') --paths '/*' --profile $Profile | Out-Null
''
'DONE. Last step: in the Discord developer portal, OAuth2 > Redirects, add exactly:'
"   $(Out 'DiscordRedirectUri')"
