#!/usr/bin/env bash
# Blue-Green deployment for one service.
#   Usage: ./scripts/blue-green-deploy.sh <service-name> <full-image-reference>
# 1. find the colour currently receiving traffic (the Service selector)
# 2. deploy the new image to the idle colour and wait until it is Ready
# 3. smoke-test the idle pods directly
# 4. switch the Service selector -> instant cut-over with zero downtime
# 5. keep the old colour running (1 replica) for instant rollback
set -euo pipefail
NS=kandyhomes
SVC="$1"
IMAGE="$2"
HEALTH_PATH=/health; [ "$SVC" = "frontend" ] && HEALTH_PATH=/

ACTIVE=$(kubectl -n "$NS" get svc "$SVC" -o jsonpath='{.spec.selector.color}')
IDLE=$([ "$ACTIVE" = "blue" ] && echo green || echo blue)
ACTIVE_IMAGE=$(kubectl -n "$NS" get deploy "$SVC-$ACTIVE" -o jsonpath='{.spec.template.spec.containers[0].image}')
ACTIVE_READY=$(kubectl -n "$NS" get deploy "$SVC-$ACTIVE" -o jsonpath='{.status.readyReplicas}')

# First install: nothing live yet, so just bring up the active colour.
if [[ "$ACTIVE_IMAGE" == *IMAGE_TAG* || -z "$ACTIVE_READY" || "$ACTIVE_READY" == "0" ]]; then
  echo "[$SVC] first deployment -> $ACTIVE"
  kubectl -n "$NS" set image "deploy/$SVC-$ACTIVE" "$SVC=$IMAGE"
  kubectl -n "$NS" scale "deploy/$SVC-$ACTIVE" --replicas=2
  kubectl -n "$NS" rollout status "deploy/$SVC-$ACTIVE" --timeout=300s
  exit 0
fi
if [[ "$ACTIVE_IMAGE" == "$IMAGE" ]]; then
  echo "[$SVC] $IMAGE is already live on $ACTIVE - nothing to do"; exit 0
fi

REPLICAS=$(kubectl -n "$NS" get deploy "$SVC-$ACTIVE" -o jsonpath='{.spec.replicas}')
[ "${REPLICAS:-0}" -lt 2 ] && REPLICAS=2
echo "[$SVC] live=$ACTIVE ($ACTIVE_IMAGE) -> deploying $IMAGE to $IDLE"
kubectl -n "$NS" set image "deploy/$SVC-$IDLE" "$SVC=$IMAGE"
kubectl -n "$NS" scale "deploy/$SVC-$IDLE" --replicas="$REPLICAS"
kubectl -n "$NS" rollout status "deploy/$SVC-$IDLE" --timeout=300s

echo "[$SVC] smoke test on $IDLE pods"
PORT=$(kubectl -n "$NS" get svc "$SVC" -o jsonpath='{.spec.ports[0].targetPort}')
for IP in $(kubectl -n "$NS" get pods -l "app=$SVC,color=$IDLE" -o jsonpath='{.items[*].status.podIP}'); do
  kubectl -n "$NS" run "smoke-$SVC-$RANDOM" --rm -i --restart=Never --quiet \
    --image=curlimages/curl:8.10.1 -- curl -fsS --max-time 10 -o /dev/null "http://$IP:$PORT$HEALTH_PATH" \
    || { echo "[$SVC] smoke test FAILED - traffic stays on $ACTIVE"; kubectl -n "$NS" scale "deploy/$SVC-$IDLE" --replicas=0; exit 1; }
done

echo "[$SVC] switching traffic $ACTIVE -> $IDLE"
kubectl -n "$NS" patch svc "$SVC" -p "{\"spec\":{\"selector\":{\"app\":\"$SVC\",\"color\":\"$IDLE\"}}}"
kubectl -n "$NS" patch hpa "$SVC" -p "{\"spec\":{\"scaleTargetRef\":{\"name\":\"$SVC-$IDLE\"}}}" || true

# Keep one pod of the previous version warm so rollback is instant.
kubectl -n "$NS" scale "deploy/$SVC-$ACTIVE" --replicas=1
echo "[$SVC] done: live=$IDLE, standby=$ACTIVE"
