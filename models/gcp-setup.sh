#!/usr/bin/env bash
# One-time Google Cloud setup for the model runners (models/README.md → "Hosting on Google Cloud Run",
# steps 3–7). Run it in Google Cloud Shell, signed in as the project owner:
#
# (read it first: it runs with your owner rights)
#   curl -sL https://raw.githubusercontent.com/regen-farmer/regenworks/dev/models/gcp-setup.sh -o gcp-setup.sh
#   bash gcp-setup.sh <project-id>
#
# Before: create the project, link billing and set the 300 kr/month budget in the console (steps 1–2).
# It is safe to run again: what exists already is kept. It prints the values for GitHub at the end.
# No keys or tokens are printed: the SHAMBA token is generated straight into Secret Manager.
set -euo pipefail

PROJECT="${1:?usage: bash gcp-setup.sh <project-id>}"
REGION="europe-west1"
REPO_NAME="models"
GITHUB_REPO="regen-farmer/regenworks"
GITHUB_OWNER_ID="53621950" # regen-farmer's numeric GitHub id, so a renamed or re-created repo name can't match
POOL="github"
PROVIDER="regenworks"
RUNNER="model-runner@${PROJECT}.iam.gserviceaccount.com"
DEPLOYER="github-deployer@${PROJECT}.iam.gserviceaccount.com"

step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
exists() { "$@" >/dev/null 2>&1; }

gcloud config set project "$PROJECT" >/dev/null
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"

step "3. APIs (fails here if billing isn't linked to the project yet)"
gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  iamcredentials.googleapis.com iam.googleapis.com sts.googleapis.com cloudresourcemanager.googleapis.com

step "4. Artifact Registry: private Docker repository '$REPO_NAME' in $REGION"
exists gcloud artifacts repositories describe "$REPO_NAME" --location="$REGION" ||
  gcloud artifacts repositories create "$REPO_NAME" --repository-format=docker --location="$REGION" \
    --description="Grove model runners (private)"

step "5. Secret Manager: 'shamba-api-token' (random value, stored in the EU)"
if exists gcloud secrets describe shamba-api-token; then
  echo "exists, kept"
else
  openssl rand -base64 48 | tr -d '\n' |
    gcloud secrets create shamba-api-token --replication-policy=user-managed --locations="$REGION" --data-file=-
fi

step "6. Service accounts"
exists gcloud iam service-accounts describe "$RUNNER" ||
  gcloud iam service-accounts create model-runner --display-name="Model runner (Cloud Run runs as it)"
exists gcloud iam service-accounts describe "$DEPLOYER" ||
  gcloud iam service-accounts create github-deployer --display-name="GitHub Actions deployer"
# model-runner: no project roles, only read access to its one secret.
# New service accounts can take a little while before they can be given roles, so retry.
for i in 1 2 3 4 5 6 7 8; do
  if gcloud secrets add-iam-policy-binding shamba-api-token \
      --member="serviceAccount:$RUNNER" --role=roles/secretmanager.secretAccessor >/dev/null 2>&1; then break; fi
  [ "$i" = 8 ] && { echo "The new service accounts aren't ready yet. Wait a minute and run the script again."; exit 1; }
  sleep 5
done
# github-deployer: deploy Cloud Run, push to the one repository, act as model-runner only
gcloud projects add-iam-policy-binding "$PROJECT" \
  --member="serviceAccount:$DEPLOYER" --role=roles/run.admin --condition=None >/dev/null
gcloud artifacts repositories add-iam-policy-binding "$REPO_NAME" --location="$REGION" \
  --member="serviceAccount:$DEPLOYER" --role=roles/artifactregistry.writer >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$RUNNER" \
  --member="serviceAccount:$DEPLOYER" --role=roles/iam.serviceAccountUser >/dev/null
echo "roles set"

step "7. Workload Identity Federation (GitHub, keyless; only $GITHUB_REPO's 'models' environment)"
exists gcloud iam workload-identity-pools describe "$POOL" --location=global ||
  gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="GitHub Actions"
if exists gcloud iam workload-identity-pools providers describe "$PROVIDER" --location=global --workload-identity-pool="$POOL"; then
  echo "provider exists, kept (its condition isn't changed by running this again)"
else
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --location=global \
    --workload-identity-pool="$POOL" --display-name="regenworks" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.environment=assertion.environment" \
    --attribute-condition="assertion.repository == '${GITHUB_REPO}' && assertion.repository_owner_id == '${GITHUB_OWNER_ID}' && assertion.environment == 'models'"
fi
gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository/${GITHUB_REPO}" >/dev/null
echo "done"

cat <<EOF

=====================================================================
Done. Now in GitHub → regen-farmer/regenworks → Settings (step 8):

Environments → New environment "models":
  required reviewer: you; deployment branches: main and dev

Secrets and variables → Actions
  Secrets:
    GCP_WORKLOAD_IDENTITY_PROVIDER = projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/providers/${PROVIDER}
    GCP_SERVICE_ACCOUNT            = ${DEPLOYER}
  Variables:
    GCP_PROJECT_ID                 = ${PROJECT}
    GCP_REGION                     = ${REGION}
    GCP_ARTIFACT_REPO              = ${REPO_NAME}
    GCP_RUNTIME_SERVICE_ACCOUNT    = ${RUNNER}

Then (step 9): Actions → "Deploy model runner (Google Cloud Run)" → Run workflow → shamba.

The SHAMBA token for Render (MODEL_SHAMBA_TOKEN) is in Secret Manager. To copy it, run:
  gcloud secrets versions access latest --secret=shamba-api-token; echo
and paste it straight into Render. Don't put it in a chat or a file.
=====================================================================
EOF
