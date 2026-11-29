#!/usr/bin/env bash
# Instant rollback: point the Service back to the standby colour.
#   Usage: ./scripts/rollback.sh <service-name>
set -euo pipefail
NS=kandyhomes; SVC="$1"
ACTIVE=$(kubectl -n "$NS" get svc "$SVC" -o jsonpath='{.spec.selector.color}')
STANDBY=$([ "$ACTIVE" = "blue" ] && echo green || echo blue)
kubectl -n "$NS" scale "deploy/$SVC-$STANDBY" --replicas=2
kubectl -n "$NS" rollout status "deploy/$SVC-$STANDBY" --timeout=180s
kubectl -n "$NS" patch svc "$SVC" -p "{\"spec\":{\"selector\":{\"app\":\"$SVC\",\"color\":\"$STANDBY\"}}}"
kubectl -n "$NS" patch hpa "$SVC" -p "{\"spec\":{\"scaleTargetRef\":{\"name\":\"$SVC-$STANDBY\"}}}" || true
echo "[$SVC] rolled back: live=$STANDBY"
