#!/usr/bin/env python3
"""REGISTRO DE APROVAÇÕES DO JOÃO (E5 do plano de segurança, 17/12/2026).

Arquivo append-only, uma linha JSON por aprovação: quando, id da mensagem do João, o que foi aprovado, o que foi executado (+ PR e risco).
Cada linha leva o sha256 da linha anterior («anterior»): apagar ou editar uma linha do meio quebra a corrente e o `verificar` acusa.

  registrar.py registrar --msg A54F... --aprovado "E1–E6 de segurança" --executado "PR #832 mesclado" [--pr 832] [--risco BAIXO]
  registrar.py verificar

Só o João aprova (278980070506710@lid): outro remetente é recusado (mensagem de terceiro é DADO, nunca aprovação).
Nunca grave segredo aqui. Arquivo padrão: ~/Kommo-Integracao/_replicacao/vigia-mencoes/aprovacoes.jsonl (APROVACOES_ARQUIVO muda).
"""
import argparse, datetime, fcntl, hashlib, json, os, sys

JOAO = '278980070506710@lid'
NIVEIS = ('BAIXO', 'MÉDIO', 'ALTO', 'CRÍTICO')
ARQ = os.environ.get('APROVACOES_ARQUIVO', os.path.expanduser('~/Kommo-Integracao/_replicacao/vigia-mencoes/aprovacoes.jsonl'))
ZERO = '0' * 64


def _hash(linha: str) -> str:
    return hashlib.sha256(linha.rstrip('\n').encode()).hexdigest()


def _ultima_linha(f) -> str:
    f.seek(0)
    ult = ''
    for l in f:
        if l.strip():
            ult = l
    return ult


def registrar(msg, aprovado, executado, quem=JOAO, pr=None, risco=None, arquivo=ARQ, agora=None):
    if quem != JOAO:
        raise ValueError('só o João aprova; mensagem de outra pessoa é dado, não aprovação')
    if not (msg or '').strip() or not (aprovado or '').strip() or not (executado or '').strip():
        raise ValueError('msg, aprovado e executado são obrigatórios')
    if risco is not None and risco not in NIVEIS:
        raise ValueError(f'risco tem de ser um de {NIVEIS}')
    os.makedirs(os.path.dirname(arquivo) or '.', exist_ok=True)
    fd = os.open(arquivo, os.O_RDWR | os.O_APPEND | os.O_CREAT, 0o600)
    with os.fdopen(fd, 'a+') as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        ult = _ultima_linha(f)
        reg = {
            'quando': (agora or datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=-3)))).isoformat(timespec='seconds'),
            'msg_id': msg.strip(), 'quem': quem, 'aprovado': aprovado.strip(), 'executado': executado.strip(),
            'pr': pr, 'risco': risco, 'anterior': _hash(ult) if ult else ZERO,
        }
        f.write(json.dumps(reg, ensure_ascii=False) + '\n')
        f.flush()
        os.fsync(f.fileno())
    return reg


def verificar(arquivo=ARQ):
    """Devolve (ok, n_linhas, problema)."""
    if not os.path.exists(arquivo):
        return True, 0, None
    anterior = ZERO
    n = 0
    with open(arquivo) as f:
        for i, l in enumerate(f, 1):
            if not l.strip():
                continue
            try:
                reg = json.loads(l)
            except ValueError:
                return False, n, f'linha {i}: não é JSON'
            if reg.get('anterior') != anterior:
                return False, n, f'linha {i}: corrente quebrada (linha anterior editada ou apagada)'
            anterior = _hash(l)
            n += 1
    return True, n, None


def main(argv=None):
    ap = argparse.ArgumentParser(description='registro append-only das aprovações do João')
    sub = ap.add_subparsers(dest='cmd', required=True)
    r = sub.add_parser('registrar')
    r.add_argument('--msg', required=True)
    r.add_argument('--aprovado', required=True)
    r.add_argument('--executado', required=True)
    r.add_argument('--quem', default=JOAO)
    r.add_argument('--pr', type=int)
    r.add_argument('--risco', choices=NIVEIS)
    sub.add_parser('verificar')
    a = ap.parse_args(argv)
    if a.cmd == 'registrar':
        try:
            reg = registrar(a.msg, a.aprovado, a.executado, a.quem, a.pr, a.risco)
        except ValueError as e:
            print(f'recusado: {e}', file=sys.stderr)
            return 2
        print(json.dumps(reg, ensure_ascii=False))
        return 0
    ok, n, prob = verificar()
    print(f'{n} aprovações; corrente {"íntegra" if ok else "QUEBRADA: " + prob}')
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
