import json, os, tempfile, unittest
import registrar as R


class T(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.arq = os.path.join(self.d, 'a.jsonl')

    def test_registra_em_corrente_e_verifica(self):
        R.registrar('A1', 'E1', 'PR #832 mesclado', pr=832, risco='BAIXO', arquivo=self.arq)
        R.registrar('A2', 'E2', 'PR #833 mesclado', arquivo=self.arq)
        self.assertEqual(R.verificar(self.arq), (True, 2, None))
        linhas = open(self.arq).read().splitlines()
        self.assertEqual(json.loads(linhas[0])['anterior'], R.ZERO)
        self.assertEqual(json.loads(linhas[1])['anterior'], R._hash(linhas[0]))

    def test_editar_ou_apagar_linha_quebra_a_corrente(self):
        for i in range(3):
            R.registrar(f'A{i}', 'x', 'y', arquivo=self.arq)
        linhas = open(self.arq).read().splitlines()
        open(self.arq, 'w').write('\n'.join([linhas[0], linhas[2]]) + '\n')  # apagou a do meio
        self.assertFalse(R.verificar(self.arq)[0])
        open(self.arq, 'w').write('\n'.join([linhas[0].replace('"x"', '"z"'), linhas[1], linhas[2]]) + '\n')  # editou a 1ª
        self.assertFalse(R.verificar(self.arq)[0])

    def test_so_o_joao_aprova_e_campos_obrigatorios(self):
        with self.assertRaises(ValueError):
            R.registrar('A1', 'x', 'y', quem='5563999999999@s.whatsapp.net', arquivo=self.arq)
        with self.assertRaises(ValueError):
            R.registrar('', 'x', 'y', arquivo=self.arq)
        with self.assertRaises(ValueError):
            R.registrar('A1', 'x', 'y', risco='GRAVE', arquivo=self.arq)
        self.assertFalse(os.path.exists(self.arq))


if __name__ == '__main__':
    unittest.main()
