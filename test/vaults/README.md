# Player vault and trade tests

Runs the real API and Discord bot handlers against a local DynamoDB (moto), with Scryfall, Moxfield and Discord faked.
`cards.json` is real Scryfall card data used as the fake Scryfall.

```bash
pip install "moto[server]"
moto_server -p 5011 &
cd test/vaults && npm i @aws-sdk/client-dynamodb @aws-sdk/lib-dynamodb @aws-sdk/client-lambda @aws-sdk/client-ssm
node ../../api/build.mjs
NODE_PATH=$PWD/node_modules node test.js
```
