# Sets up (or updates) the KTL Discord bot: /battle start, /battle winner, [[card]] slab entries,
# battle announcements, and the hourly decks-forum watcher.
#
# It asks for: the server ID, the channel IDs, the app's Public Key, and the bot token.
# The token is typed hidden and saved encrypted in SSM Parameter Store; it is never printed.
#
# Usage:  .\infra\setup-discord-bot.ps1             (asks for everything)
#         .\infra\setup-discord-bot.ps1 -KeepToken -GuideFor vaults,requests,trades   (redeploy; post only the new how-tos)
#         .\infra\setup-discord-bot.ps1 -KeepToken  (reuses the saved token, e.g. for a redeploy)
param(
  [string]$GuildId, [string]$DecksChannelId, [string]$BattleChannelId, [string]$SlabChannelId, [string]$PublicKey,
  [switch]$KeepToken, [switch]$SkipGuides, [string[]]$GuideFor = @('slab', 'battle', 'vaults', 'requests', 'trades'),
  [string]$Profile = 'gridconnect-sso', [string]$Region = 'us-east-1', [string]$Stack = 'ktl-app', [string]$AppName = 'ktl'
)
$ErrorActionPreference = 'Stop'
aws sts get-caller-identity --profile $Profile *> $null; if ($LASTEXITCODE -ne 0) { aws sso login --profile $Profile }
$acct = aws sts get-caller-identity --profile $Profile --query Account --output text
$art = "ktl-artifacts-$acct"
$prev = @{}; (aws cloudformation describe-stacks --stack-name $Stack --profile $Profile --region $Region --query 'Stacks[0].Parameters' --output json | ConvertFrom-Json) | ForEach-Object { $prev[$_.ParameterKey] = $_.ParameterValue }
function Ask($label, $current, $optional) {
  $hint = if ($current -and $current -ne '****') { " [Enter keeps $current]" } elseif ($optional) { ' [Enter to skip]' } else { '' }
  $v = Read-Host "$label$hint"; if (-not $v) { $v = $current }
  if ($v -and $v -ne '****' -and $v -notmatch '^[0-9a-fA-F]{64}$' -and $v -notmatch '^\d{15,22}$') { throw "That doesn't look right for: $label" }
  return $v
}
'Turn on Developer Mode in Discord (User Settings > Advanced), then right-click to Copy ID.'
if (-not $GuildId) { $GuildId = Ask 'Server ID (right-click the server icon > Copy Server ID)' $prev.DiscordGuildId }
if (-not $BattleChannelId) { $BattleChannelId = Ask 'battle-request channel ID' $prev.BattleChannelId }
if (-not $SlabChannelId) { $SlabChannelId = Ask 'Slab entry channel ID' $prev.SlabChannelId }
if (-not $DecksChannelId) { $DecksChannelId = Ask 'Decks forum channel ID' $prev.DecksChannelId $true }
if (-not $PublicKey) { $PublicKey = Ask 'App Public Key (Developer Portal > General Information)' $prev.DiscordPublicKey }
if (-not ($GuildId -and $BattleChannelId -and $SlabChannelId -and $PublicKey)) { throw 'Server ID, both channel IDs and the Public Key are needed.' }

$param = "/$AppName/$Stack/discord-bot-token"
if (-not $KeepToken) {
  $sec = Read-Host 'Bot token (hidden; Developer Portal > Bot > Reset Token)' -AsSecureString
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
  if ($plain.Length -lt 50) { throw 'That does not look like a bot token.' }
  $tmp = New-TemporaryFile
  try { [IO.File]::WriteAllText($tmp.FullName, $plain); aws ssm put-parameter --name $param --type SecureString --overwrite --value "file://$($tmp.FullName)" --profile $Profile --region $Region | Out-Null }
  finally { Remove-Item $tmp.FullName -Force; $plain = $null }
  if ($LASTEXITCODE -ne 0) { throw 'Saving the token failed.' }
  'Token saved to SSM (encrypted).'
}

# Package the API, the bot and the deck watcher.
node api/build.mjs; if ($LASTEXITCODE -ne 0) { throw 'catalog build failed' }
$keys = @{}
$packs = @{ api = @('api\index.js', 'api\battles.js', 'api\playervault.js', 'api\catalog.json', 'api\package.json'); bot = @('bot\index.js', 'bot\package.json', 'api\battles.js', 'api\playervault.js', 'api\catalog.json'); watcher = @('watcher\index.js', 'watcher\package.json') }
foreach ($name in $packs.Keys) {
  $zip = Join-Path $env:TEMP "ktl-$name.zip"; if (Test-Path $zip) { Remove-Item $zip }
  Compress-Archive -Path $packs[$name] -DestinationPath $zip
  $k = "$name-$((Get-FileHash $zip).Hash.Substring(0,12)).zip"
  aws s3 cp $zip "s3://$art/$k" --profile $Profile --region $Region | Out-Null
  $keys[$name] = $k
}

$keep = 'AppName','BudgetEmail','BudgetLimitUsd','CognitoDomainPrefix','EnableDiscord','DiscordClientId','DiscordClientSecret','BridgeClientSecret','BridgeCodeBucket','BridgeCodeKey','SiteDomain','SiteZoneId','AdminDiscordIds'
$params = @($keep | ForEach-Object { "ParameterKey=$_,UsePreviousValue=true" }) +
  "ParameterKey=ApiCodeKey,ParameterValue=$($keys.api)" + "ParameterKey=BotCodeKey,ParameterValue=$($keys.bot)" +
  "ParameterKey=WatcherCodeKey,ParameterValue=$(if ($DecksChannelId) { $keys.watcher } else { '' })" +
  "ParameterKey=DiscordGuildId,ParameterValue=$GuildId" + "ParameterKey=DecksChannelId,ParameterValue=$DecksChannelId" +
  "ParameterKey=BattleChannelId,ParameterValue=$BattleChannelId" + "ParameterKey=SlabChannelId,ParameterValue=$SlabChannelId" +
  "ParameterKey=DiscordPublicKey,ParameterValue=$PublicKey"
aws cloudformation update-stack --stack-name $Stack --template-body file://infra/template.yaml --parameters $params `
  --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM --profile $Profile --region $Region | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'update-stack failed' }
'Updating the stack (a minute or two)...'
aws cloudformation wait stack-update-complete --stack-name $Stack --profile $Profile --region $Region
if ($LASTEXITCODE -ne 0) { throw 'Stack update did not finish cleanly. Check the CloudFormation console.' }

# Register the /battle and /vault commands in your server (instant for a single server).
$appId = $prev.DiscordClientId
$tok = aws ssm get-parameter --name $param --with-decryption --query Parameter.Value --output text --profile $Profile --region $Region
$body = Get-Content bot\commands.json -Raw
Invoke-RestMethod -Method Put -Uri "https://discord.com/api/v10/applications/$appId/guilds/$GuildId/commands" -Headers @{ Authorization = "Bot $tok"; 'User-Agent' = 'KTLBot/1.0' } -ContentType 'application/json' -Body $body | Out-Null
'/battle and /vault commands registered.'
# Post the how-to in each channel (first run only; pass -SkipGuides to stop it, or re-post by deleting the old one first).
if (-not $SkipGuides) {
  $g = Get-Content bot\guides.json -Raw -Encoding UTF8 | ConvertFrom-Json
  $h = @{ Authorization = "Bot $tok"; 'User-Agent' = 'KTLBot/1.0' }
  $prev2 = @{}; (aws cloudformation describe-stacks --stack-name $Stack --profile $Profile --region $Region --query 'Stacks[0].Parameters' --output json | ConvertFrom-Json) | ForEach-Object { $prev2[$_.ParameterKey] = $_.ParameterValue }
  $chan = @{ slab = $SlabChannelId; battle = $BattleChannelId; vaults = $prev2.VaultsChannelId; requests = $prev2.RequestsChannelId; trades = $prev2.TradesChannelId }
  foreach ($pair in @($GuideFor | Where-Object { $chan[$_] -and $g.$_ } | ForEach-Object { ,@($chan[$_], $g.$_) })) {
    try { Invoke-RestMethod -Method Post -Uri "https://discord.com/api/v10/channels/$($pair[0])/messages" -Headers $h -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes((@{ content = $pair[1]; allowed_mentions = @{ parse = @() } } | ConvertTo-Json -Compress))) | Out-Null; "How-to posted in channel $($pair[0])." }
    catch { "Could not post in channel $($pair[0]): $($_.Exception.Message). Check the bot can see and send messages there." }
  }
}
$tok = $null

$url = aws cloudformation describe-stacks --stack-name $Stack --profile $Profile --region $Region --query "Stacks[0].Outputs[?OutputKey=='BotInteractionsUrl'].OutputValue" --output text
''
'LAST STEP: in the Discord Developer Portal > General Information, set Interactions Endpoint URL to:'
"  $url"
'and press Save Changes. Discord checks it right away; it should save without an error.'
