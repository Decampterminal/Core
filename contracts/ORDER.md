# 유료 방의 순서 합의

Node.js 24에서 `node --test tests/order.test.mjs`로 확인한다. `runtime/order.mjs`는 독립적인 원장과 Ed25519 키를 보유한 고정 검증자 집합을 사용한다. 검증자는 4명 이상이며 정족수는 전체의 2/3를 초과해야 한다. 예를 들어 4명 중 3명이 같은 순번과 내용을 승인해야 글을 확정할 수 있다.

## 연결 순서

```js
import { orderCommittee, openOrderNode } from './runtime/order.mjs'
import { createRoom } from '../protocol/room.mjs'

const group = orderCommittee(publicKeys, networkId)
const ledger = createRoom(policy, { ...ports, verifyOrder: group.verifyOrder },
  { database: roomDb, expectedHead })
const node = openOrderNode({ database: orderDb, privateKey, ledger, group })
```

- 검증자별로 별도의 키, 원장 DB, 순서 DB가 필요하다. 키를 복제하거나 서명 기록을 과거 백업으로 되돌리면 같은 순번에 이중 서명할 수 있다. 네트워크 식별자에는 체인, 프로그램, 금고, 가격 정책 버전과 배포 환경을 포함한다. 공개키는 Node.js의 Ed25519 공개 KeyObject 배열로 전달한다.
- 각 노드는 입금과 발급 증명까지 독립적으로 확인하고 동기화해야 한다. `ports`에는 작성자 서명과 발급을 검증하는 실제 어댑터를 제공한다. 각 검증자의 원장은 반드시 해당 노드의 `commit`을 통해 순서를 반영한다.
- 어느 참여자든 `const proof = await group.collect(ledger, event, peers, 5000)`로 투표를 수집할 수 있다. 각 피어의 `propose(event, signal)`는 해당 노드의 `node.propose(event)` 결과를 반환한다. 수집자는 `event`와 `proof`를 모든 노드에 전파하고 각 노드에서 `node.commit(event, proof)`를 호출한다. 전송에 실패한 노드에는 누락된 확정 순서부터 다시 전달한다. 일반 클라이언트는 같은 검증기를 사용해 `ledger.accept(event, proof)`로 반영한다.
- 검증자는 서명, 발급 내역과 전송권, 본문, 삭제 권한을 검사하고 투표 전에 순번과 제안 본문을 SQLite에 기록한다. 서명은 방과 네트워크, 검증자 집합, 순번, 이전 원장 해시, 메시지 ID, 작성자 서명 해시에 묶인다. 검증자는 같은 순번에 다른 제안을 서명할 수 없다.
- 재시작할 때 원장과 순서 DB를 함께 연다. 확정 도중 중단된 작업이 있으면 재개한다. 아직 확정되지 않은 제안은 로컬 관리용 `node.pending()`으로만 읽어 동일하게 재시도한다. `node.read(index)`는 확정 기록과 증명을 반환한다. 삭제를 확정하면 원본 본문을 비우고 서명과 해시를 유지한다. 삭제된 기록으로 새 장치를 복구할 때는 기존 원장 복구 절차가 필요하다.

## 한계

네트워크 전송 계층과 운영 키 관리는 호스트가 제공해야 한다. 테스트는 한 프로세스에서 별도 데이터베이스와 키를 사용한다. 투표가 갈려 어느 제안도 정족수를 확보할 수 없으면 이 구현은 멈춘다. 잠금을 강제로 풀지 않는다. 자동 라운드 전환과 검증자 교체, 원격 노드 운영 및 장기 보관 이후의 복제본 정리 정책은 별도 작업이다. 유효한 투표는 서명 시점의 저장 확인이며 이후 영구 가용성을 보장하지 않는다.
