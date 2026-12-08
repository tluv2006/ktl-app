# Turns on the hourly deck watcher (or updates it).
# Asks for the Discord server ID, the decks forum channel ID and the bot token. The token is typed
# hidden, saved straight into SSM Parameter Store as an encrypted SecureString, and never printed.
# Usage:  .\infra\deploy-watcher.ps1            (asks for everything)
#         .\infra\deploy-watcher.ps1 -KeepToken (reuses the token already saved)
param(
  [string]$GuildId,
  [string]$ChannelId,
  [switch]$KeepToken,
  [string]$Profile = 'gridconnect-sso',
  [string]$Region = 'us-east-1',
  [string]$Stack = 'ktl-app',
  [string]$AppName = 'ktl'
)
$ErrorActionPreference = 'Stop'
aws sts get-caller-identity --profile $Profile *> $null; if ($LASTEXITCODE -ne 0) { aws sso login --profile $Profile }
$acct = aws sts get-caller-identity --profile $Profile --query Account --output text
$art = "ktl-artifacts-$acct"
if (-not $GuildId) { $GuildId = Read-Host 'Discord server ID (right-click the server icon > Copy Server ID)' }
if (-not $ChannelId) { $ChannelId = Read-Host 'Decks forum channel ID (right-click the forum > Copy Channel ID)' }
if ($GuildId -notmatch '^\d{15,22}$' -or $ChannelId -notmatch '^\d{15,22}$') { throw 'IDs must be the long numbers Discord copies.' }

$param = "/$AppName/$Stack/discord-bot-token"
if (-not $KeepToken) {
  $sec = Read-Host 'Bot token (hidden)' -AsSecureString
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
  if ($plain.Length -lt 50) { throw 'That does not look like a bot token.' }
  $tmp = New-TemporaryFile
  try {
    [IO.File]::WriteAllText($tmp.FullName, $plain)
    aws ssm put-parameter --name $param --type SecureString --overwrite --value "file://$($tmp.FullName)" --profile $Profile --region $Region | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Saving the token failed.' }
  } finally { Remove-Item $tmp.FullName -Force; $plain = $null }
  'Token saved to SSM (encrypted).'
}

# Package the watcher and the API (the API gained the decks routes).
node api/build.mjs; if ($LASTEXITCODE -ne 0) { throw 'catalog build failed' }
$keys = @{}
foreach ($pair in @(@('api', @('api\index.js', 'api\battles.js', 'api\catalog.json', 'api\package.json')), @('watcher', @('watcher\index.js', 'watcher\package.json')))) {
  $name = $pair[0]; $zip = Join-Path $env:TEMP "ktl-$name.zip"; if (Test-Path $zip) { Remove-Item $zip }
  Compress-Archive -Path $pair[1] -DestinationPath $zip
  $k = "$name-$((Get-FileHash $zip).Hash.Substring(0,12)).zip"
  aws s3 cp $zip "s3://$art/$k" --profile $Profile --region $Region | Out-Null
  $keys[$name] = $k
}

$keep = 'AppName','BudgetEmail','BudgetLimitUsd','CognitoDomainPrefix','EnableDiscord','DiscordClientId','DiscordClientSecret','BridgeClientSecret','BridgeCodeBucket','BridgeCodeKey','SiteDomain','SiteZoneId'
$params = @($keep | ForEach-Object { "ParameterKey=$_,UsePreviousValue=true" }) +
  "ParameterKey=ApiCodeKey,ParameterValue=$($keys.api)" + "ParameterKey=WatcherCodeKey,ParameterValue=$($keys.watcher)" +
  "ParameterKey=DiscordGuildId,ParameterValue=$GuildId" + "ParameterKey=DecksChannelId,ParameterValue=$ChannelId"
aws cloudformation update-stack --stack-name $Stack --template-body file://infra/template.yaml --parameters $params `
  --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM --profile $Profile --region $Region | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'update-stack failed' }
'Updating the stack (a minute or two)...'
aws cloudformation wait stack-update-complete --stack-name $Stack --profile $Profile --region $Region

'Running the first check now...'
$out = Join-Path $env:TEMP 'ktl-watch.json'
aws lambda invoke --function-name "$Stack-deck-watcher" --profile $Profile --region $Region --cli-read-timeout 310 $out | Out-Null
Get-Content $out
