# caixai-horario

Gerador de horário escolar (spec 91 §4). Serviço interno: só a API do Gesthor chama (`CAIXAI_HORARIO_URL`).

- Motor: OR-Tools CP-SAT (estudo na spec 91 §1.3). Regras fortes garantidas; regras fracas como custo; sem solução,
  devolve o grupo de regras que trava.
- `POST /resolver` `{"instancia": InstanciaHorario, "tempo_max_s": 60}`; `GET /saude`. Token: `HORARIO_TOKEN`.
- Testes: `python -m unittest discover -s test -v` (escola média 12 turmas × 30 aulas: válida em ~5 s; com 40 s, 1 janela).
- A API confere toda grade com o verificador do core (`verificarHorario`) antes de salvar.
