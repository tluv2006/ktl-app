# Packages the API Lambda (api/) and updates the stack to use it. Keeps every other stack setting as it is.
# Usage:  .\infra\deploy-api.ps1
param(
  [string]$Profile = 'gridconnect-sso',
  [string]$Region = 'us-east-1',
  [string]$Stack = 'ktl-app'
)
$ErrorActionPreference = 'Stop'
aws sts get-caller-identity --profile $Profile *> $null; if ($LASTEXITCODE -ne 0) { aws sso login --profile $Profile }
$acct = aws sts get-caller-identity --profile $Profile --query Account --output text
$art = "ktl-artifacts-$acct"

node api/build.mjs
if ($LASTEXITCODE -ne 0) { throw 'catalog build failed' }
$zip = Join-Path $env:TEMP 'ktl-api.zip'; if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive -Path api\index.js, api\battles.js, api\playervault.js, api\tournament.js, api\catalog.json, api\package.json -DestinationPath $zip
$key = "api-$((Get-FileHash $zip).Hash.Substring(0,12)).zip"
aws s3 cp $zip "s3://$art/$key" --profile $Profile --region $Region | Out-Null

$keep = 'AppName','BudgetEmail','BudgetLimitUsd','CognitoDomainPrefix','EnableDiscord','DiscordClientId','DiscordClientSecret','BridgeClientSecret','BridgeCodeBucket','BridgeCodeKey','SiteDomain','SiteZoneId','DiscordGuildId','DecksChannelId','WatcherCodeKey','DiscordPublicKey','BattleChannelId','SlabChannelId','AdminDiscordIds','BotCodeKey'
$params = @($keep | ForEach-Object { "ParameterKey=$_,UsePreviousValue=true" }) + "ParameterKey=ApiCodeKey,ParameterValue=$key"
aws cloudformation update-stack --stack-name $Stack --template-body file://infra/template.yaml --parameters $params `
  --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM --profile $Profile --region $Region | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'update-stack failed' }
aws cloudformation wait stack-update-complete --stack-name $Stack --profile $Profile --region $Region
"API deployed: $key"
