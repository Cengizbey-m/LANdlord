#!/usr/bin/env bash
# Players must not notice a deployment. A client inside the cluster keeps asking for its remaining time while this script
# ships a new version, ships a broken one, and rolls the broken one back. One failed request fails the test.
set -euo pipefail
kube() { kubectl --namespace landlord "$@"; }

kube run client --image=curlimages/curl:8.16.0 --restart=Never --command -- sh -c '
  ok=0; failed=0
  while true; do
    if curl --silent --fail --max-time 2 --output /dev/null http://server/api/kiosk/pc-01
    then ok=$((ok + 1)); else failed=$((failed + 1)); fi
    echo "$ok $failed" > /tmp/count
    sleep 0.05
  done'
kube wait --for=condition=Ready pod/client --timeout=90s

echo "== a new version"
kube set image deployment/server server=landlord:two
kube rollout status deployment/server --timeout=120s

echo "== a broken version, which Kubernetes has to refuse"
kube set image deployment/server server=landlord:broken
if kube rollout status deployment/server --timeout=90s; then
  echo "the broken version went live"
  exit 1
fi

echo "== back to the version that worked"
kube rollout undo deployment/server
kube rollout status deployment/server --timeout=120s

read -r ok failed < <(kube exec client -- cat /tmp/count)
echo "$ok requests answered, $failed failed"
[ "$ok" -gt 100 ] && [ "$failed" -eq 0 ]
