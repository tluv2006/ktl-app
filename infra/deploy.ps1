# Usage (PowerShell, from the ktl-app folder):
#   .\infra\deploy.ps1 -BudgetEmail you@example.com -DomainPrefix ktl-alaska-2026
param(
  [Parameter(Mandatory)][string]$BudgetEmail,
  [Parameter(Mandatory)][string]$DomainPrefix,
  [string]$Profile = 'gridconnect-sso',
  [string]$Region = 'us-east-1',
  [string]$Stack = 'ktl-app'
)
$ErrorActionPreference = 'Stop'
aws sts get-caller-identity --profile $Profile *> $null; if ($LASTEXITCODE -ne 0) { aws sso login --profile $Profile }
aws cloudformation deploy --profile $Profile --region $Region --stack-name $Stack `
  --template-file infra/template.yaml --capabilities CAPABILITY_IAM `
  --parameter-overrides BudgetEmail=$BudgetEmail CognitoDomainPrefix=$DomainPrefix
function Out($k) { aws cloudformation describe-stacks --profile $Profile --region $Region --stack-name $Stack --query "Stacks[0].Outputs[?OutputKey=='$k'].OutputValue" --output text }
$bucket = Out 'SiteBucketName'; $dist = Out 'DistributionId'
$cfg = @{ apiUrl = Out 'ApiUrl'; userPoolId = Out 'UserPoolId'; clientId = Out 'UserPoolClientId'; hostedUi = Out 'HostedUiDomain'; region = $Region } | ConvertTo-Json
npm run build
$cfg | Set-Content -Encoding utf8 dist/config.json
aws s3 sync dist "s3://$bucket" --delete --profile $Profile --region $Region
aws cloudfront create-invalidation --distribution-id $dist --paths '/*' --profile $Profile | Out-Null
"Live at: $(Out 'SiteUrl')"
"Create your admin: aws cognito-idp admin-create-user --user-pool-id $(Out 'UserPoolId') --username YOU@EMAIL --profile $Profile"
"then: aws cognito-idp admin-add-user-to-group --user-pool-id $(Out 'UserPoolId') --username YOU@EMAIL --group-name admin --profile $Profile"
