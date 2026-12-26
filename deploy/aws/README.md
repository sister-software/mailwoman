# AWS CloudFormation Deployment Templates

Three AWS deployment templates match Mailwoman's storage and compute economics:

| Template                 | Best for                                   | Storage strategy                                                                     |
| ------------------------ | ------------------------------------------ | ------------------------------------------------------------------------------------ |
| `serverless-lambda.yaml` | `< 5M` requests/month, spiky traffic       | Private S3 + `ObjectRangeVFS` (`createS3ByteSource`), `$0` same-region S3 transfer   |
| `fargate-ssd.yaml`       | `>= 5M` requests/month or `+osm` (`33 GB`) | ARM64 ECS Fargate (`0.5-1 vCPU`, `2 GiB`, `21-40 GiB` ephemeral SSD syncing from S3) |
| `ec2-graviton.yaml`      | Lowest flat steady-state compute cost      | `t4g.medium` / `c7g.medium` Graviton + encrypted `gp3` SSD + IMDSv2 required         |

## API Gateway vs. CloudFront for POST and Tile Traffic

- `serverless-lambda.yaml` fronts `POST /parse`, `POST /geocode`, and `GET`/`POST /reverse` with **API Gateway HTTP API** (`AWS::ApiGatewayV2::Api`) rather than CloudFront OAC + Lambda Function URLs, avoiding CloudFront's `POST` body-hashing `403` failure mode.
- For public `GET`-only `/collections/*/tiles/*` traffic, CloudFront Pro (`$15/month`) caps at `10M` requests/month before jumping to CloudFront Business (`$200/month`). Above `10M` tile requests/month or multi-TB egress, pair AWS VPC geocoding with Cloudflare R2 (`$0/GB` egress) for public tiles.

## Validation

Validate templates offline without Python using the repository WASM health check (`@aws/cloudformation-validate`) and `cfn-guard`:

```sh
yarn mwops health cloudformation-templates
cfn-guard validate --data deploy/aws/ --rules <guard-rules>
```
