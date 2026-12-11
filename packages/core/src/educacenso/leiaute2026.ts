// GERADO por packages/core/scripts/educacenso_leiaute.py a partir do leiaute oficial do Inep (layout_de_importacao_e_exportacao_2026.xlsx). Não editar à mão.
import type { Leiaute } from "./leiaute.js";

export const LEIAUTE_2026: Leiaute = {
 "ano": 2026,
 "versao": "oficial Inep 2026 (layout_de_importacao_e_exportacao_2026.xlsx)",
 "situacao": "oficial",
 "delimitador": "|",
 "registros": [
  {
   "tipo": "00",
   "descricao": "Identificação da escola",
   "campos": [
    {
     "n": 1,
     "nome": "Tipo de registro",
     "obg": "s",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser preenchido com 00"
     ]
    },
    {
     "n": 2,
     "nome": "Código de escola - Inep",
     "obg": "s",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Deve ter 8 caracteres numéricos",
      "Deve estar de acordo com a UF do município informado em [Município]",
      "Deve ser uma entidade existente no cadastro do Inep",
      "Deve estar entre as escolas abrangidas pelo perfil do informante",
      "Não pode ser escola extinta em anos anteriores",
      "Não pode estar com status de fechada no Educacenso"
     ]
    },
    {
     "n": 3,
     "nome": "Situação de funcionamento",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2 ou 3"
     ],
     "dominio": {
      "1": "Em atividade",
      "2": "Paralisada",
      "3": "Extinta"
     }
    },
    {
     "n": 4,
     "nome": "Data de início do ano letivo",
     "obg": "c",
     "tm": 10,
     "tipo": "data",
     "regras": [
      "Deve ser uma data válida entre 29/05/2025 e 27/05/2026 no formato dd/mm/aaaa quando [Situação de funcionamento] for 1, senão deve ser nulo"
     ]
    },
    {
     "n": 5,
     "nome": "Data de término do ano letivo",
     "obg": "c",
     "tm": 10,
     "tipo": "data",
     "regras": [
      "Deve ser uma data válida a partir de 28/05/2026 e posterior a [Data de início do ano escola], e anterior a 26/05/2027 no formato dd/mm/aaaa quando [Data de início do ano letivo] for preenchido, senão deve ser nulo"
     ]
    },
    {
     "n": 6,
     "nome": "Nome da escola",
     "obg": "s",
     "tm": 100,
     "tipo": "alfa",
     "regras": [
      "Deve ter de 4 a 100 caracteres permitidos"
     ]
    },
    {
     "n": 7,
     "nome": "CEP",
     "obg": "s",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Deve ter 8 caracteres numéricos",
      "Deve ser existente na base DNE para o [Município] informado"
     ]
    },
    {
     "n": 8,
     "nome": "Município",
     "obg": "s",
     "tm": 7,
     "tipo": "num",
     "regras": [
      "Deve ter 7 caracteres numéricos",
      "Deve existir na tabela de municípios",
      "Apenas usuários com perfil Inep, Setec ou Estado podem alterar esse dado"
     ]
    },
    {
     "n": 9,
     "nome": "Distrito",
     "obg": "s",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ter 2 caracteres numéricos",
      "Deve ser um código existente na tabela de distritos para o [Município] informado"
     ]
    },
    {
     "n": 10,
     "nome": "Endereço",
     "obg": "s",
     "tm": 100,
     "tipo": "alfa",
     "regras": [
      "Deve ter até 100 caracteres permitidos"
     ]
    },
    {
     "n": 11,
     "nome": "Número",
     "obg": "n",
     "tm": 100,
     "tipo": "alfa",
     "regras": [
      "Quando preenchido, deve ter até 10 caracteres permitidos"
     ]
    },
    {
     "n": 12,
     "nome": "Complemento",
     "obg": "n",
     "tm": 20,
     "tipo": "alfa",
     "regras": [
      "Quando preenchido, deve ter até 20 caracteres permitidos"
     ]
    },
    {
     "n": 13,
     "nome": "Bairro",
     "obg": "n",
     "tm": 50,
     "tipo": "alfa",
     "regras": [
      "Quando preenchido, deve ter até 50 caracteres permitidos"
     ]
    },
    {
     "n": 14,
     "nome": "DDD",
     "obg": "n",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Quando preenchido, pelo menos um dos campos [Telefone] e [Outro telefone de contato] deve ser informado",
      "Se não preenchido, os campos [Telefone] e [Outro telefone de contato] devem ser nulos",
      "Quando preenchido, deve ser um DDD conforme o [Município]"
     ]
    },
    {
     "n": 15,
     "nome": "Telefone",
     "obg": "n",
     "tm": 9,
     "tipo": "num",
     "regras": [
      "Quando preenchido, deve ter 8 ou 9 caracteres numéricos não uniformes",
      "O primeiro caractere só pode ser 9 quando houver 9 caracteres"
     ]
    },
    {
     "n": 16,
     "nome": "Outro telefone de contato",
     "obg": "n",
     "tm": 9,
     "tipo": "num",
     "regras": [
      "Quando preenchido, deve ter 8 ou 9 caracteres numéricos, não uniformes, diferente de [Telefone]",
      "O primeiro caractere só pode ser 9 quando hover 9 caracteres"
     ]
    },
    {
     "n": 17,
     "nome": "Endereço eletrônico (e-mail) da escola",
     "obg": "n",
     "tm": 100,
     "tipo": "email",
     "regras": [
      "Se preenchido, deve ter até 100 caracteres permitidos",
      "Regra de validação de e-mail : not REGEXP_LIKE (tx_contato, \"/^[-A-Z0-9~!$%^&*_=+}{\\'?]+(\\.[-A-Z0-9~!$%^&*_=+}{\\'?]+)*@([A-Z0-9_][-A-Z0-9_]*(\\.[-A-Z0-9_]+)*\\.(AERO|ARPA|BIZ|COM|COOP|EDU|GOV|INFO|INT|MIL|MUSEUM|NAME|NET|ORG|PRO|TRAVEL|MOBI|[A-Z][A-Z])|([0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}))(:[0-9]{1,5})?$/i\""
     ]
    },
    {
     "n": 18,
     "nome": "Código do órgão regional de ensino",
     "obg": "n",
     "tm": 5,
     "tipo": "alfa",
     "regras": [
      "Deve ter até 5 caracteres permitidos",
      "Quando preenchido, deve estar de acordo com o estado do [Município]",
      "Deve ser nulo quando a escola enviada for federal vinculada à Setec",
      "Apenas usuários com perfil Inep ou Estado podem alterar esse dado"
     ]
    },
    {
     "n": 19,
     "nome": "Localização / Zona da escola",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1 ou 2",
      "Apenas usuários com perfil Inep, Setec ou Estado podem alterar esse dado"
     ],
     "dominio": {
      "1": "Urbana",
      "2": "Rural"
     }
    },
    {
     "n": 20,
     "nome": "Localização diferenciada da escola",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2, 3, 7 ou 8",
      "Não pode ser 1 quando [Localização/ Zona da escola] for 1"
     ],
     "dominio": {
      "1": "Área de assentamento",
      "2": "Terra indígena",
      "3": "Comunidade quilombola",
      "7": "Não está em área de localização diferenciada",
      "8": "Área onde se localizam povos e comunidades tradicionais"
     }
    },
    {
     "n": 21,
     "nome": "Dependência administrativa",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2, 3, ou 4",
      "Não pode ser 3 quando [Município] for 5300108",
      "Apenas usuários com perfil Inep ou Estado podem alterar esse dado",
      "Usuários com perfil Setec só podem informar 1"
     ],
     "dominio": {
      "1": "Federal",
      "2": "Estadual",
      "3": "Municipal",
      "4": "Privada"
     }
    },
    {
     "n": 22,
     "nome": "Secretaria de Educação/Ministério da Educação",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Dependência administrativa] for 1, 2 ou 3, senão deve ser nulo",
      "Apenas usuários com perfil \"Secretaria estadual\" podem alterar esse dado quando a escola tiver uma secretaria estadual como entidade superior",
      "Apenas usuários com perfil \"Secretaria estadual\" ou \"Secretaria municipal\" podem alterar esse dado quando a escola tiver uma secretaria municipal como entidade superior",
      "Deve ser 1 quando a escola tiver \"Setec\" como entidade superior"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 23,
     "nome": "Secretaria de Segurança Pública/Forças Armadas/Militar",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Dependência administrativa] for 1, 2 ou 3, senão deve ser nulo",
      "Apenas usuários com perfil \"Secretaria estadual\" podem alterar esse dado quando a escola tiver uma secretaria estadual como entidade superior",
      "Apenas usuários com perfil \"Secretaria estadual\" ou \"Secretaria municipal\" podem alterar esse dado quando a escola tiver uma secretaria municipal como entidade superior",
      "Deve ser 0 quando a escola tiver \"Setec\" como entidade superior"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 24,
     "nome": "Secretaria da Saúde/Ministério da Saúde",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Dependência administrativa] for 1, 2 ou 3, senão deve ser nulo",
      "Apenas usuários com perfil \"Secretaria estadual\" podem alterar esse dado quando a escola tiver uma secretaria estadual como entidade superior",
      "Apenas usuários com perfil \"Secretaria estadual\" ou \"Secretaria municipal\" podem alterar esse dado quando a escola tiver uma secretaria municipal como entidade superior",
      "Deve ser 0 quando a escola tiver \"Setec\" como entidade superior"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 25,
     "nome": "Outro órgão da administração pública",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Dependência administrativa] for 1, 2 ou 3, senão deve ser nulo",
      "Apenas usuários com perfil \"Secretaria estadual\" podem alterar esse dado quando a escola tiver uma secretaria estadual como entidade superior",
      "Apenas usuários com perfil \"Secretaria estadual\" ou \"Secretaria municipal\" podem alterar esse dado quando a escola tiver uma secretaria municipal como entidade superior",
      "Deve ser 0 quando a escola tiver \"Setec\" como entidade superior"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 26,
     "nome": "Empresa, grupos empresariais do setor privado ou pessoa física",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Situação de funcionamento] for 1 e [Dependência administrativa] for 4, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 27,
     "nome": "Sindicatos de trabalhadores ou patronais, associações, cooperativas",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Situação de funcionamento] for 1 e [Dependência administrativa] for 4, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 28,
     "nome": "Organização não governamental (ONG) - nacional ou internacional",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Situação de funcionamento] for 1 e [Dependência administrativa] for 4, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 29,
     "nome": "Instituição sem fins lucrativos",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Situação de funcionamento] for 1 e [Dependência administrativa] for 4, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 30,
     "nome": "Sistema S (Sesi, Senai, Sesc, outros)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Situação de funcionamento] for 1 e [Dependência administrativa] for 4, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 31,
     "nome": "Organização da Sociedade Civil de Interesse Público (Oscip)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Situação de funcionamento] for 1 e [Dependência administrativa] for 4, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 32,
     "nome": "Categoria da escola privada",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2, 3 ou 4 quando [Dependência administrativa] for 4, senão deve ser nulo"
     ],
     "dominio": {
      "1": "Particular",
      "2": "Comunitária",
      "3": "Confessional",
      "4": "Filantrópica"
     }
    },
    {
     "n": 33,
     "nome": "Secretaria Estadual como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Situação de funcionamento] for 1, senão deve ser nulo",
      "Apenas usuários com perfil Inep, Estado ou Setec podem alterar esse dado"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 34,
     "nome": "Secretaria Municipal como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Situação de funcionamento] for 1, senão deve ser nulo",
      "Apenas usuários com perfil Inep, Estado, Município ou Setec podem alterar esse dado"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 35,
     "nome": "Termo de colaboração (Lei nº 13.019/2014)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Secretaria Estadual como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 36,
     "nome": "Termo de fomento (Lei nº 13.019/2014)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Secretaria Estadual como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 37,
     "nome": "Acordo de cooperação (Lei nº 13.019/2014)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Secretaria Estadual como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 38,
     "nome": "Contrato de prestação de serviço",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Secretaria Estadual como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 39,
     "nome": "Termo de cooperação técnica e financeira",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Secretaria Estadual como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 40,
     "nome": "Contrato de consórcio público/Convênio de cooperação",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Secretaria Estadual como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 41,
     "nome": "Termo de colaboração (Lei nº 13.019/2014)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Secretaria Municipal como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 42,
     "nome": "Termo de fomento (Lei nº 13.019/2014)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Secretaria Municipal como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 43,
     "nome": "Acordo de cooperação (Lei nº 13.019/2014)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Secretaria Municipal como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 44,
     "nome": "Contrato de prestação de serviço",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Secretaria Municipal como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 45,
     "nome": "Termo de cooperação técnica e financeira",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Secretaria Municipal como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 46,
     "nome": "Contrato de consórcio público/Convênio de cooperação",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Secretaria Municipal como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 47,
     "nome": "CNPJ da mantenedora principal da escola privada",
     "obg": "c",
     "tm": 14,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido quando [Situação de funcionamento] for 1 e [Dependência administrativa] for 4, sendo obrigatório quando [Instituição sem fins lucrativos] for 1 e [Regulamentação/ autorização no conselho ou órgão municipal, estadual ou federal de educação] for 1, senão deve ser nulo, quando preenchido, deve ser um CNPJ válido"
     ]
    },
    {
     "n": 48,
     "nome": "Número do CNPJ da escola privada",
     "obg": "n",
     "tm": 14,
     "tipo": "num",
     "regras": [
      "Deve ser nulo quando [Situação de funcionamento] não for 1 ou [Dependência administrativa] não for 4, e, quando preenchido, deve ser um CNPJ válido"
     ]
    },
    {
     "n": 49,
     "nome": "Regulamentação/ autorização no conselho ou órgão municipal, estadual ou federal de educação",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0, 1 ou 2 quando [Situação de funcionamento] for 1, senão deve ser nulo",
      "Apenas usuários com perfil Inep, Estado ou Setec podem alterar esse dado"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim",
      "2": "Em tramitação"
     }
    },
    {
     "n": 50,
     "nome": "Esfera administrativa do conselho ou órgão responsável pela regulamentação/ autorização",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando [Dependência Administrativa] for 1, o perfil Inep deve informar 1 ou 6, o perfil Setec deve informar 6",
      "Quando [Dependência Administrativa] for 2, o perfil Inep, Sec. Estadual e Sec. Municipal, devem informar 2",
      "Quando [Dependência Administrativa] for 3 ou 4, o perfil Inep, Sec. Estadual e Sec. Municipal, devem informar 2, 3 ou 4",
      "Quando [Dependência Administrativa] for 4, e [Município] for 5300108, o perfil Inep, Sec. Estadual, devem informar 2",
      "O campo deve ser nulo quando estiver fora das regras anteriores. (Este dado não será alterado no Banco de Dados quando for nulo)"
     ],
     "dominio": {
      "1": "Federal",
      "2": "Estadual",
      "3": "Municipal",
      "4": "Estadual e Municipal",
      "6": "Federal SETEC"
     }
    },
    {
     "n": 51,
     "nome": "Unidade vinculada à escola de educação básica ou unidade ofertante de educação superior",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0, 1 ou 2 somente quando [Situação de funcionamento] for 1, senão deve ser nulo",
      "Deve ser 0 quando a escola atual já tiver sido informada como escola sede de outra instituição de ensino"
     ],
     "dominio": {
      "0": "Sem vínculo com outra instituição",
      "1": "Unidade vinculada a escola de educação básica",
      "2": "Unidade ofertante de educação superior"
     }
    },
    {
     "n": 52,
     "nome": "Código da Escola Sede",
     "obg": "c",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Deve ser preenchido quando [Unidade vinculada a escola de educação básica ou unidade ofertante de ensino superior] for 1, senão deve ser nulo",
      "Quando preenchido, deve ter 8 caracteres numéricos",
      "Quando preenchido, deve ser o código de uma escola ativa e diferente da escola atual",
      "Quando preenchido, deve ser o código de uma escola da mesma dependência administrativa e UF da escola atual"
     ]
    },
    {
     "n": 53,
     "nome": "Código da IES",
     "obg": "c",
     "tm": 9,
     "tipo": "num",
     "regras": [
      "Deve ser preenchido quando [Unidade vinculada a escola de educação básica ou unidade ofertante de ensino superior] for 2, senão deve ser nulo",
      "Quando preenchido, deve ser o código de uma IES existente na \"Tabela de IES\", não paralisada ou extinta",
      "Quando preenchido, deve ser o código de uma IES da mesma esfera da escola atual, ou seja, pública com pública e privada com privada. As IES públicas são as que tem a dependência administrativa igual a 1 (federal), 2 (estadual) ou 3 (municipal). As IES privadas são as que tem a dependência administrativa igual a 4 (privada)"
     ]
    }
   ],
   "grupos": [
    {
     "campos": "22 a 25",
     "nome": "Órgão ao qual a escola pública está vinculada",
     "regra": "Pelo menos um dos campos de 22 a 25 deve ser 1 quando [Dependência administrativa] for 1, 2 ou 3"
    },
    {
     "campos": "26 a 31",
     "nome": "Mantenedora da escola privada",
     "regra": "Pelo menos um dos campos de 26 a 31 deve ser 1 quando [Situação de funcionamento] for 1 e [Dependência administrativa] for 4"
    },
    {
     "campos": "35 a 40",
     "nome": "Forma(s) de contratação da parceria ou convênio entre a escola e a Secretaria Estadual de Educação",
     "regra": "Pelo menos um dos campos de 35 a 40 deve ser 1 quando [Secretaria Estadual como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1"
    },
    {
     "campos": "41 a 46",
     "nome": "Forma(s) de contratação da parceria ou convênio entre a escola e a Secretaria Municipal de Educação",
     "regra": "Pelo menos um dos campos de 41 a 46 deve 1 quando [Secretaria Municipal como poder público responsável pela parceria ou convênio entre a Administração Pública e outras instituições] for 1"
    }
   ]
  },
  {
   "tipo": "10",
   "descricao": "Caracterização e infraestrutura da escola",
   "campos": [
    {
     "n": 1,
     "nome": "Tipo de registro",
     "obg": "s",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser preenchido com 10"
     ]
    },
    {
     "n": 2,
     "nome": "Código de escola - Inep",
     "obg": "s",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Deve ser igual a [Código de escola - Inep] do registro 00 antecedente"
     ]
    },
    {
     "n": 3,
     "nome": "Prédio escolar",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 4,
     "nome": "Sala(s) em outra escola",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 5,
     "nome": "Galpão/ rancho/ paiol/ barracão",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 6,
     "nome": "Unidade de atendimento Socioeducativa",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 7,
     "nome": "Unidade Prisional",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 8,
     "nome": "Outros",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 9,
     "nome": "Forma de ocupação do prédio",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser1, 2 ou 3 quando [Prédio escolar] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "1": "Próprio",
      "2": "Alugado",
      "3": "Cedido"
     }
    },
    {
     "n": 10,
     "nome": "Prédio escolar compartilhado com outra escola",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Prédio escolar] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 11,
     "nome": "Código da escola com a qual compartilha (1)",
     "obg": "c",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Deve ter 8 caracteres numéricos quando [Prédio escolar compartilhado com outra escola] for 1, senão deve ser nulo",
      "Quando preenchido deve ser uma escola em atividade, ser do mesmo estado e diferente da escola atual"
     ]
    },
    {
     "n": 12,
     "nome": "Código da escola com a qual compartilha (2)",
     "obg": "c",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Quando preenchido, deve ter 8 caracteres numéricos",
      "Quando preenchido deve ser uma escola em atividade, ser do mesmo estado e diferente da escola atual"
     ]
    },
    {
     "n": 13,
     "nome": "Código da escola com a qual compartilha (3)",
     "obg": "c",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Quando preenchido, deve ter 8 caracteres numéricos",
      "Quando preenchido deve ser uma escola em atividade, ser do mesmo estado e diferente da escola atual"
     ]
    },
    {
     "n": 14,
     "nome": "Código da escola com a qual compartilha (4)",
     "obg": "c",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Quando preenchido, deve ter 8 caracteres numéricos",
      "Quando preenchido deve ser uma escola em atividade, ser do mesmo estado e diferente da escola atual"
     ]
    },
    {
     "n": 15,
     "nome": "Código da escola com a qual compartilha (5)",
     "obg": "c",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Quando preenchido, deve ter 8 caracteres numéricos",
      "Quando preenchido deve ser uma escola em atividade, ser do mesmo estado e diferente da escola atual"
     ]
    },
    {
     "n": 16,
     "nome": "Código da escola com a qual compartilha (6)",
     "obg": "c",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Quando preenchido, deve ter 8 caracteres numéricos",
      "Quando preenchido deve ser uma escola em atividade, ser do mesmo estado e diferente da escola atual"
     ]
    },
    {
     "n": 17,
     "nome": "Fornece água potável para o consumo humano",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 18,
     "nome": "Rede pública",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 19,
     "nome": "Poço artesiano",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 20,
     "nome": "Cacimba/ cisterna / poço",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 21,
     "nome": "Fonte/ rio / igarapé/ riacho/ córrego.",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 22,
     "nome": "Carro-pipa",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 23,
     "nome": "Não há abastecimento de água",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Não pode ser 1 quando qualquer dos campos antecedentes (do grupo) for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 24,
     "nome": "Rede pública",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 25,
     "nome": "Gerador movido a combustível fóssil",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 26,
     "nome": "Fontes de energia renováveis ou alternativas (gerador a biocombustível e/ou biodigestores, eólica, solar, outras)",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 27,
     "nome": "Não há energia elétrica",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Não pode ser 1 quando qualquer dos campos antecedentes (do grupo) for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 28,
     "nome": "Rede pública",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 29,
     "nome": "Fossa séptica",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 30,
     "nome": "Fossa rudimentar/comum",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Não pode ser 1 quando [Fossa séptica] for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 31,
     "nome": "Não há esgotamento sanitário",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Não pode ser 1 quando qualquer dos campos de antecendentes (do grupo) for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 32,
     "nome": "Serviço de coleta",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 33,
     "nome": "Queima",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 34,
     "nome": "Enterra",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 35,
     "nome": "Leva a uma destinação final licenciada pelo poder público",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 36,
     "nome": "Descarta em outra área",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 37,
     "nome": "Separação do lixo/resíduos",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 38,
     "nome": "Reaproveitamento/reutilização",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 39,
     "nome": "Reciclagem",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 40,
     "nome": "Não faz tratamento",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 41,
     "nome": "Almoxarifado",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 42,
     "nome": "Área de vegetação ou gramado",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 43,
     "nome": "Auditório",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 44,
     "nome": "Banheiro",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Deve ser 1 quando qualquer dos campos de [Banheiro acessível adequado ao uso de pessoas com deficiência ou mobilidade reduzida] a [Banheiro ou vestiário com chuveiro] for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 45,
     "nome": "Banheiro acessível adequado ao uso de pessoas com deficiência ou mobilidade reduzida",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 46,
     "nome": "Banheiro adequado à educação infantil",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 47,
     "nome": "Banheiro exclusivo para os funcionários",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 48,
     "nome": "Banheiro ou vestiário com chuveiro",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 49,
     "nome": "Biblioteca",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 50,
     "nome": "Cozinha",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 51,
     "nome": "Despensa",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 52,
     "nome": "Dormitório de aluno(a)",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 53,
     "nome": "Dormitório de professor(a)",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 54,
     "nome": "Laboratório de ciências",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 55,
     "nome": "Laboratório de informática",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 56,
     "nome": "Laboratório de robótica [novo em 2026]",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 57,
     "nome": "Laboratório específico para a educação profissional",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 58,
     "nome": "Parque infantil",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 59,
     "nome": "Pátio coberto",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 60,
     "nome": "Pátio descoberto",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 61,
     "nome": "Piscina",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 62,
     "nome": "Quadra de esportes coberta",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 63,
     "nome": "Quadra de esportes descoberta",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 64,
     "nome": "Refeitório",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 65,
     "nome": "Sala de repouso para aluno(a)",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 66,
     "nome": "Sala/ateliê de artes",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 67,
     "nome": "Sala de música/coral",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 68,
     "nome": "Sala/estúdio de dança",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 69,
     "nome": "Sala multiuso (música, dança e artes)",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 70,
     "nome": "Terreirão (área para prática desportiva e recreação sem cobertura, sem piso e sem edificações)",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 71,
     "nome": "Viveiro/criação de animais",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 72,
     "nome": "Sala de diretoria",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 73,
     "nome": "Sala de leitura",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 74,
     "nome": "Sala de professores",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 75,
     "nome": "Sala de recursos multifuncionais para atendimento educacional especializado (AEE)",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 76,
     "nome": "Sala de secretaria",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 77,
     "nome": "Salas de oficinas da educação profissional",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 78,
     "nome": "Estúdio de gravação e edição",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 79,
     "nome": "Área de horta, plantio e/ou produção agrícola",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 80,
     "nome": "Nenhuma das dependências relacionadas",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Não pode ser 1 quando qualquer dos campos antecedentes (do grupo) for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 81,
     "nome": "Corrimão e guarda-corpos",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 82,
     "nome": "Elevador",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 83,
     "nome": "Pisos táteis",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 84,
     "nome": "Portas com vão livre de no mínimo 80 cm",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 85,
     "nome": "Rampas",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 86,
     "nome": "Sinalização/alarme luminoso",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 87,
     "nome": "Sinalização sonora",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 88,
     "nome": "Sinalização tátil",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 89,
     "nome": "Sinalização visual (piso/paredes)",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 90,
     "nome": "Nenhum dos recursos de acessibilidade listados",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Não pode ser 1 quando qualquer dos campos antecendentes (do grupo) for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 91,
     "nome": "Quantidade de salas de aula utilizadas pela escola dentro do prédio escolar",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser número de 1 a 9999 quando [Prédio escolar] for 1, senão deve ser nulo"
     ]
    },
    {
     "n": 92,
     "nome": "Quantidade de salas de aula utilizadas pela escola fora do prédio escolar",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Quando preenchido, deve ser número de 1 a 9999, sendo obrigatório somente quando [Prédio escolar] for 0"
     ]
    },
    {
     "n": 93,
     "nome": "Quantidade de salas de aula climatizadas (com ar-condicionado, aquecedor ou climatizador)",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser um número de 1 a 9999 quando [Quantidade de salas de aula utilizadas pela escola dentro do prédio escolar] ou [Quantidade de salas de aula utilizadas pela escola fora do prédio escolar] for preenchido, senão deve ser nulo",
      "Não pode ser maior que a soma de  [Quantidade de salas de aula utilizadas pela escola dentro do prédio escolar] e [Quantidade de salas de aula utilizadas pela escola fora do prédio escolar]"
     ]
    },
    {
     "n": 94,
     "nome": "Quantidade de salas de aula com acessibilidade para pessoas com deficiência ou mobilidade reduzida",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser um número de 1 a 9999 quando [Quantidade de salas de aula utilizadas pela escola dentro do prédio escolar] ou [Quantidade de salas de aula utilizadas pela escola fora do prédio escolar] for preenchido, senão deve ser nulo",
      "Não pode ser maior que a soma de  [Quantidade de salas de aula utilizadas pela escola dentro do prédio escolar] e [Quantidade de salas de aula utilizadas pela escola fora do prédio escolar]"
     ]
    },
    {
     "n": 95,
     "nome": "Quantidade de salas de aula com Cantinho da Leitura para a Educação Infantil e o Ensino fundamental (Anos iniciais)",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser um número de 1 a 9999 quando [Quantidade de salas de aula utilizadas pela escola dentro do prédio escolar] ou [Quantidade de salas de aula utilizadas pela escola fora do prédio escolar] for preenchido, senão deve ser nulo",
      "Não pode ser maior que a soma de  [Quantidade de salas de aula utilizadas pela escola dentro do prédio escolar] e [Quantidade de salas de aula utilizadas pela escola fora do prédio escolar]"
     ]
    },
    {
     "n": 96,
     "nome": "Antena parabólica",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 97,
     "nome": "Computadores",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 98,
     "nome": "Copiadora",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 99,
     "nome": "Impressora",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 100,
     "nome": "Impressora Multifuncional",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 101,
     "nome": "Scanner",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 102,
     "nome": "Nenhum dos equipamentos listados",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Não pode ser 1 quando qualquer dos campos antecedentes (do grupo) for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 103,
     "nome": "Aparelho de DVD/Blu-ray",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 104,
     "nome": "Aparelho de som",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 105,
     "nome": "Aparelho de Televisão",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 106,
     "nome": "Lousa digital",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 107,
     "nome": "Projetor Multimídia (Data show)",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 108,
     "nome": "Computadores de mesa (desktop) em uso pelos alunos",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 109,
     "nome": "Computadores portáteis em uso pelos alunos",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 110,
     "nome": "Tablets em uso pelos alunos",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 111,
     "nome": "Para uso administrativo",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 112,
     "nome": "Para uso no processo de ensino e aprendizagem",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 113,
     "nome": "Para uso dos aluno(a)s",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 114,
     "nome": "Para uso da comunidade",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 115,
     "nome": "Não possui acesso à internet",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Não pode ser 1 quando qualquer dos campos antecedentes (do grupo) for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 116,
     "nome": "Equipamentos que os alunos usam para acessar a internet da escola",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2 ou 3 quando [Para uso dos aluno(a)s] for 1, senão deve ser nulo",
      "Não pode ser 1 ou 3 quando [Computadores de mesa (desktop)], [Computadores portáteis] e [Tablets] forem nulos"
     ],
     "dominio": {
      "1": "Computadores de mesa, portáteis e tablets da escola(laboratório de informática, biblioteca, salas de aula, etc)",
      "2": "Dispositivos pessoais (computadores portáteis, celulares, tablets, etc.)",
      "3": "Computadores de mesa, portáteis e tablets da escola (no laboratório de informática, biblioteca, sala de aula, etc.) e Dispositivos pessoais (computadores portáteis, celulares, tablets, etc.)"
     }
    },
    {
     "n": 117,
     "nome": "Internet banda larga",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Não possui acesso à internet] for 0, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 118,
     "nome": "Rede local de interligação de computadores",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0, 1, 2 ou 3",
      "Não pode ser 1 ou 3 quando quando  [Computadores] for 0, e [Equipamentos que os alunos usam para acessar a internet da escola] for nulo",
      "Deve ser 2 ou 3 quando [Equipamentos que os alunos usam para acessar a internet da escola] for 2 ou 3"
     ],
     "dominio": {
      "0": "Não há rede local interligando computadores",
      "1": "A cabo",
      "2": "Wireless",
      "3": "A cabo e Wireless"
     }
    },
    {
     "n": 119,
     "nome": "Agrônomos(as), horticultores(as), técnicos ou monitores(as) responsáveis pela gestão da área de horta, plantio e/ou produção agrícola",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 120,
     "nome": "Assistente social [novo em 2026]",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 121,
     "nome": "Auxiliares de secretaria ou auxiliares administrativos, atendentes",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 122,
     "nome": "Auxiliar de serviços gerais, porteiro(a), zelador(a), faxineiro(a), jardineiro(a)",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 123,
     "nome": "Bibliotecário(a), auxiliar de biblioteca ou monitor(a) da sala de leitura",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 124,
     "nome": "Bombeiro(a) brigadista, profissionais de assistência a saúde (urgência e emergência), enfermeiro(a), técnico(a) de enfermagem e socorrista",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 125,
     "nome": "Coordenador(a) de turno/disciplinar",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 126,
     "nome": "Fonoaudiólogo(a)",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 127,
     "nome": "Nutricionista",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 128,
     "nome": "Psicólogo(a) escolar",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 129,
     "nome": "Profissionais de preparação e segurança alimentar, cozinheiro(a), merendeira e auxiliar de cozinha",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 130,
     "nome": "Profissionais de apoio e supervisão pedagógica: (pedagogo(a), coordenador(a) pedagógico(a), orientador(a) educacional, supervisor(a) escolar e coordenador(a) de área de ensino",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 131,
     "nome": "Secretário(a) escolar",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 132,
     "nome": "Segurança, guarda ou segurança patrimonial",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 133,
     "nome": "Técnicos(as), monitores(as), supervisores(as) ou auxiliares de laboratório(s), de apoio a tecnologias educacionais ou em multimeios/multimídias eletrônico-digitais.",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 134,
     "nome": "Vice-diretor(a) ou diretor(a) adjunto(a), profissionais responsáveis pela gestão administrativa e/ou financeira",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 135,
     "nome": "Orientador(a) comunitário(a)",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 136,
     "nome": "Tradutor e Intérprete de Libras para atendimento em outros ambientes da escola que não seja sala de aula",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 137,
     "nome": "Revisor de texto Braille, assistente vidente (assistente de revisão do texto em Braille)",
     "obg": "n",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser nulo ou número de 1 a 9999"
     ]
    },
    {
     "n": 138,
     "nome": "Não há funcionários para as funções listadas",
     "obg": "n",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1 quando todos os campos antecedentes (do grupo) forem nulos, senão deve ser nulo"
     ],
     "dominio": {
      "1": "Sim"
     }
    },
    {
     "n": 139,
     "nome": "Alimentação escolar para os aluno(a)s",
     "obg": "s",
     "tm": 1,
     "tipo": "num",
     "regras": [
      "Deve ser 0 ou 1",
      "Se for 1 deve haver pelo menos um registro 20 para essa escola com [Tipo de mediação didático-pedagógica] igual a 1 ou 2"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 140,
     "nome": "Acervo multimídia",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 141,
     "nome": "Brinquedos para educação infantil",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 142,
     "nome": "Conjunto de materiais científicos",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 143,
     "nome": "Equipamento para amplificação e difusão de som/áudio",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 144,
     "nome": "Equipamentos audiovisuais para produção estudantil [novo em 2026]",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 145,
     "nome": "Equipamentos e instrumentos para atividades em área de horta, plantio e/ou produção agrícola",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 146,
     "nome": "Instrumentos musicais para conjunto, banda/fanfarra e/ou aulas de música",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 147,
     "nome": "Jogos educativos",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 148,
     "nome": "Kits de robótica [novo em 2026]",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 149,
     "nome": "Materiais para atividades culturais e artísticas",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 150,
     "nome": "Materiais para a educação emocional e mediação de conflitos [novo em 2026]",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 151,
     "nome": "Materiais para educação profissional",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 152,
     "nome": "Materiais para prática desportiva e recreação",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 153,
     "nome": "Materiais pedagógicos para a educação bilíngue de surdos",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 154,
     "nome": "Materiais pedagógicos para a educação escolar indígena",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 155,
     "nome": "Materiais pedagógicos para a educação das relações étnicos raciais",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 156,
     "nome": "Materiais pedagógicos para a educação do campo",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 157,
     "nome": "Materiais pedagógicos para a educação escolar quilombola",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 158,
     "nome": "Materiais pedagógicos para a educação especial",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 159,
     "nome": "Nenhum dos instrumentos listados",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Não pode ser 1 quando qualquer dos campos antecedentes (do grupo) for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 160,
     "nome": "Língua em que o ensino é ministrado",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0, 1, 2 ou 3"
     ],
     "dominio": {
      "0": "Não oferece educação índigena",
      "1": "Língua indígena",
      "2": "Língua portuguesa",
      "3": "Língua indígena e língua portuguesa"
     }
    },
    {
     "n": 161,
     "nome": "Código da língua indígena 1",
     "obg": "c",
     "tm": 5,
     "tipo": "num",
     "regras": [
      "Deve ser um código de língua indígena válido quando [Língua em que o ensino é ministrado] for 1 ou 3, senão deve ser nulo"
     ],
     "tabela": "Línguas Indígenas"
    },
    {
     "n": 162,
     "nome": "Código da língua indígena 2",
     "obg": "c",
     "tm": 5,
     "tipo": "num",
     "regras": [
      "Deve ser um código de língua indígena válido e não repetido quando [Língua em que o ensino é ministrado] for 1 ou 3, senão, deve ser nulo"
     ],
     "tabela": "Línguas Indígenas"
    },
    {
     "n": 163,
     "nome": "Código da língua indígena 3",
     "obg": "c",
     "tm": 5,
     "tipo": "num",
     "regras": [
      "Deve ser um código de língua indígena válido e não repetido quando [Língua em que o ensino é ministrado] for 1 ou 3, senão, deve ser nulo"
     ],
     "tabela": "Línguas Indígenas"
    },
    {
     "n": 164,
     "nome": "A escola faz exame de seleção para ingresso de seus aluno(a)s (avaliação por prova e /ou analise curricular)",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 165,
     "nome": "Autodeclarado preto, pardo ou indígena (PPI)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [A escola faz exame de seleção para ingresso de seus aluno(a)s (avaliação por prova e /ou analise curricular)] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 166,
     "nome": "Condição de renda",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [A escola faz exame de seleção para ingresso de seus aluno(a)s (avaliação por prova e /ou analise curricular)] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 167,
     "nome": "Oriundo de escola pública",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [A escola faz exame de seleção para ingresso de seus aluno(a)s (avaliação por prova e /ou analise curricular)] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 168,
     "nome": "Pessoa com deficiência (PCD)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [A escola faz exame de seleção para ingresso de seus aluno(a)s (avaliação por prova e /ou analise curricular)] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 169,
     "nome": "Outros grupos que não os listados",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [A escola faz exame de seleção para ingresso de seus aluno(a)s (avaliação por prova e /ou analise curricular)] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 170,
     "nome": "Sem reservas de vagas para sistema de cotas (ampla concorrência)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [A escola faz exame de seleção para ingresso de seus aluno(a)s (avaliação por prova e /ou analise curricular)] for 1, senão deve ser nulo",
      "Não pode ser 1 quando qualquer dos campos antecedentes (do grupo) for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 171,
     "nome": "A escola possui site ou blog ou página em redes sociais para comunicação institucional",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 172,
     "nome": "A escola compartilha espaços para atividades de integração escola-comunidade",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 173,
     "nome": "A escola usa espaços e equipamentos do entorno escolar para atividades regulares com os aluno(a)s",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 174,
     "nome": "Associação de Pais",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 175,
     "nome": "Associação de pais e mestres",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 176,
     "nome": "Conselho escolar",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 177,
     "nome": "Grêmio estudantil",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 178,
     "nome": "Outros",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 179,
     "nome": "Não há órgãos colegiados em funcionamento",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Não pode ser 1 quando qualquer dos campos antecedentes (do grupo) for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 180,
     "nome": "O projeto político pedagógico ou a proposta pedagógica da escola (conforme art. 12 da LDB) foi atualizada nos últimos 12 meses até a data de referência",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0, 1 ou 2"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim",
      "2": "A escola não possui projeto político pedagógico/proposta pedagógica"
     }
    },
    {
     "n": 181,
     "nome": "A escola desenvolve ações na área de educação ambiental?",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 182,
     "nome": "Como conteúdo dos componentes/campos de experiências presentes no currículo",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [A escola desenvolve ações na área de educação ambiental?] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 183,
     "nome": "Como um componente curricular especial, específico, flexível ou eletivo",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [A escola desenvolve ações na área de educação ambiental?] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 184,
     "nome": "Como um eixo estruturante do currículo",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [A escola desenvolve ações na área de educação ambiental?] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 185,
     "nome": "Em eventos",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [A escola desenvolve ações na área de educação ambiental?] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 186,
     "nome": "Em projetos transversais ou interdisciplinares",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [A escola desenvolve ações na área de educação ambiental?] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 187,
     "nome": "Nenhuma das opções listadas",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [A escola desenvolve ações na área de educação ambiental?] for 1, senão deve ser nulo",
      "Não pode ser 1 quando qualquer dos campos antecedentes (do grupo) for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    }
   ],
   "grupos": [
    {
     "campos": "3 a 8",
     "nome": "Local de funcionamento da escola",
     "regra": "Pelo menos um dos campos de 3 a 8 deve 1"
    },
    {
     "campos": "11 a 16",
     "nome": "Código da escola com a qual compartilha",
     "regra": "Não pode haver dois dos campos de 11 a 16 com valor igual"
    },
    {
     "campos": "18 a 23",
     "nome": "Abastecimento de água",
     "regra": "Pelo menos um dos campos de 18 a 23 deve ser preenchido com 1"
    },
    {
     "campos": "24 a 27",
     "nome": "Fonte de energia elétrica",
     "regra": "Pelo menos um dos campos de 24 a 27 deve ser preenchido com 1"
    },
    {
     "campos": "28 a 31",
     "nome": "Esgotamento sanitário",
     "regra": "Pelo menos um dos campos de 28 a 31 deve ser preenchido com 1"
    },
    {
     "campos": "32 a 36",
     "nome": "Destinação do lixo",
     "regra": "Pelo menos um dos campos de 32 a 36 deve ser preenchido com 1"
    },
    {
     "campos": "37 a 40",
     "nome": "Tratamento do lixo/resíduos que a escola realiza",
     "regra": "Pelo menos um dos campos de 37 a 40 deve ser preenchido com 1"
    },
    {
     "campos": "41 a 80",
     "nome": "Dependências físicas existentes na escola",
     "regra": "Pelo menos um dos campos de 41 a 80 deve ser preenchido com 1"
    },
    {
     "campos": "81 a 90",
     "nome": "Recursos de acessibilidade para pessoas com deficiência ou mobilidade reduzida nas vias de circulação internas na escola",
     "regra": "Pelo menos um dos campos de 81 a 90 deve ser preenchido com 1"
    },
    {
     "campos": "96 a 102",
     "nome": "Equipamentos existentes na escola para uso técnico e administrativo",
     "regra": "Pelo menos um dos campos de 96 a 102 deve ser preenchido com 1"
    },
    {
     "campos": "111 a 115",
     "nome": "Acesso à internet",
     "regra": "Pelo menos um dos campos de 111 a 115 deve ser preenchido com 1"
    },
    {
     "campos": "119 a 138",
     "nome": "Total de profissionais que atuam nas seguintes funções na escola",
     "regra": "Pelo menos um dos campos de 119 a 138 deve ser preenchido"
    },
    {
     "campos": "140 a 159",
     "nome": "Instrumentos e materiais socioculturais e/ou pedagógicos em uso na escola para o desenvolvimento de atividades de ensino-aprendizagem",
     "regra": "Pelo menos um dos campos de 140 a 159 deve ser preenchido"
    },
    {
     "campos": "165 a 170",
     "nome": "Reserva de vagas por sistema de cotas para grupos específicos de aluno(a)s",
     "regra": "Pelo menos um dos campos de 165 a 170 deve ser 1 quando [A escola faz exame de seleção para ingresso de seus aluno(a)s (avaliação por prova e /ou analise curricular)] for 1"
    },
    {
     "campos": "174 a 179",
     "nome": "Órgãos colegiados em funcionamento na escola",
     "regra": "Pelo menos um dos campos de 174 a 179 deve ser preenchido com 1"
    },
    {
     "campos": "182 a 187",
     "nome": "Informe de qual(quais) forma(s) a educação ambiental é desenvolvida na escola:",
     "regra": "Pelo menos um dos campos de 182 a 187 deve ser preenchido com 1 quando o [A escola desenvolve ações na área de educação ambiental?] for 1"
    }
   ]
  },
  {
   "tipo": "20",
   "descricao": "Turma",
   "campos": [
    {
     "n": 1,
     "nome": "Tipo de registro",
     "obg": "s",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser preenchido com 20"
     ]
    },
    {
     "n": 2,
     "nome": "Código de escola - Inep",
     "obg": "s",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Deve ser igual a [Código de escola - Inep] do registro 00 antecedente"
     ]
    },
    {
     "n": 3,
     "nome": "Código da Turma na Entidade/Escola",
     "obg": "s",
     "tm": 20,
     "tipo": "alfa",
     "regras": [
      "Deve ser um código exclusivo com até 20 caracteres (não deve haver mais de uma turma por escola com mesmo código)"
     ]
    },
    {
     "n": 4,
     "nome": "Código da Turma - Inep",
     "obg": "n",
     "tm": 0,
     "tipo": "alfa",
     "regras": [
      "Deve ser nulo (esse campo é usado somente na Exportação)"
     ]
    },
    {
     "n": 5,
     "nome": "Nome da Turma",
     "obg": "s",
     "tm": 80,
     "tipo": "alfa",
     "regras": [
      "Deve ter até 80 caracteres permitidos"
     ]
    },
    {
     "n": 6,
     "nome": "Tipo de mediação didático-pedagógica",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2 ou 3"
     ],
     "dominio": {
      "1": "Presencial",
      "2": "Semipresencial",
      "3": "Educação a distância – EAD"
     }
    },
    {
     "n": 7,
     "nome": "Domingo",
     "obg": "c",
     "tm": 11,
     "tipo": "hora",
     "regras": [
      "Deve ser nulo quando [Tipo de mediação didático-pedagógica] não for 1",
      "Quando preenchido deve estar no formato hh:mm-hh:mm (horário inicial - horário final)",
      "As horas devem estar no padrão de 24 horas [00 a 23] de dois dígitos, os minutos devem ser múltiplos de 5 [00 a 55] de dois dígitos, o horário inicial deve ser menor que o horário-final"
     ]
    },
    {
     "n": 8,
     "nome": "Segunda-feira",
     "obg": "c",
     "tm": 11,
     "tipo": "hora",
     "regras": [
      "Deve ser nulo quando [Tipo de mediação didático-pedagógica] não for 1",
      "Quando preenchido deve estar no formato hh:mm-hh:mm (horário inicial - horário final)",
      "As horas devem estar no padrão de 24 horas [00 a 23] de dois dígitos, os minutos devem ser múltiplos de 5 [00 a 55] de dois dígitos, o horário inicial deve ser menor que o horário-final"
     ]
    },
    {
     "n": 9,
     "nome": "Terça-feira",
     "obg": "c",
     "tm": 11,
     "tipo": "hora",
     "regras": [
      "Deve ser nulo quando [Tipo de mediação didático-pedagógica] não for 1",
      "Quando preenchido deve estar no formato hh:mm-hh:mm (horário inicial - horário final)",
      "As horas devem estar no padrão de 24 horas [00 a 23] de dois dígitos, os minutos devem ser múltiplos de 5 [00 a 55] de dois dígitos, o horário inicial deve ser menor que o horário-final"
     ]
    },
    {
     "n": 10,
     "nome": "Quarta-feira",
     "obg": "c",
     "tm": 11,
     "tipo": "hora",
     "regras": [
      "Deve ser nulo quando [Tipo de mediação didático-pedagógica] não for 1",
      "Quando preenchido deve estar no formato hh:mm-hh:mm (horário inicial - horário final)",
      "As horas devem estar no padrão de 24 horas [00 a 23] de dois dígitos, os minutos devem ser múltiplos de 5 [00 a 55] de dois dígitos, o horário inicial deve ser menor que o horário-final"
     ]
    },
    {
     "n": 11,
     "nome": "Quinta-feira",
     "obg": "c",
     "tm": 11,
     "tipo": "hora",
     "regras": [
      "Deve ser nulo quando [Tipo de mediação didático-pedagógica] não for 1",
      "Quando preenchido deve estar no formato hh:mm-hh:mm (horário inicial - horário final)",
      "As horas devem estar no padrão de 24 horas [00 a 23] de dois dígitos, os minutos devem ser múltiplos de 5 [00 a 55] de dois dígitos, o horário inicial deve ser menor que o horário-final"
     ]
    },
    {
     "n": 12,
     "nome": "Sexta-feira",
     "obg": "c",
     "tm": 11,
     "tipo": "hora",
     "regras": [
      "Deve ser nulo quando [Tipo de mediação didático-pedagógica] não for 1",
      "Quando preenchido deve estar no formato hh:mm-hh:mm (horário inicial - horário final)",
      "As horas devem estar no padrão de 24 horas [00 a 23] de dois dígitos, os minutos devem ser múltiplos de 5 [00 a 55] de dois dígitos, o horário inicial deve ser menor que o horário-final"
     ]
    },
    {
     "n": 13,
     "nome": "Sábado",
     "obg": "c",
     "tm": 11,
     "tipo": "hora",
     "regras": [
      "Deve ser nulo quando [Tipo de mediação didático-pedagógica] não for 1",
      "Quando preenchido deve estar no formato hh:mm-hh:mm (horário inicial - horário final)",
      "As horas devem estar no padrão de 24 horas [00 a 23] de dois dígitos, os minutos devem ser múltiplos de 5 [00 a 55] de dois dígitos, o horário inicial deve ser menor que o horário-final"
     ]
    },
    {
     "n": 14,
     "nome": "Tipo de turma",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 4, 5, 6 ou 9"
     ],
     "dominio": {
      "4": "Atividade complementar",
      "5": "Atendimento educacional especializado (AEE)",
      "6": "Curricular (etapa de ensino)",
      "9": "Curricular (etapa de ensino) com Atividade Complementar"
     }
    },
    {
     "n": 15,
     "nome": "Código 1",
     "obg": "c",
     "tm": 5,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Tipo de Atividade Complementar, quando [Tipo de turma] for 4 ou 9, senão deve ser nulo"
     ],
     "tabela": "Tipo de Atividade Complementar"
    },
    {
     "n": 16,
     "nome": "Código 2",
     "obg": "c",
     "tm": 5,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Tipo de Atividade Complementar, quando [Tipo de turma] for 4 ou 9, senão deve ser nulo"
     ],
     "tabela": "Tipo de Atividade Complementar"
    },
    {
     "n": 17,
     "nome": "Código 3",
     "obg": "c",
     "tm": 5,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Tipo de Atividade Complementar, quando [Tipo de turma] for 4 ou 9, senão deve ser nulo"
     ],
     "tabela": "Tipo de Atividade Complementar"
    },
    {
     "n": 18,
     "nome": "Código 4",
     "obg": "c",
     "tm": 5,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Tipo de Atividade Complementar, quando [Tipo de turma] for 4 ou 9, senão deve ser nulo"
     ],
     "tabela": "Tipo de Atividade Complementar"
    },
    {
     "n": 19,
     "nome": "Código 5",
     "obg": "c",
     "tm": 5,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Tipo de Atividade Complementar, quando [Tipo de turma] for 4 ou 9, senão deve ser nulo"
     ],
     "tabela": "Tipo de Atividade Complementar"
    },
    {
     "n": 20,
     "nome": "Código 6",
     "obg": "c",
     "tm": 5,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Tipo de Atividade Complementar, quando [Tipo de turma] for 4 ou 9, senão deve ser nulo"
     ],
     "tabela": "Tipo de Atividade Complementar"
    },
    {
     "n": 21,
     "nome": "Local de funcionamento diferenciado da turma",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve 0, 1, 2 ou 3",
      "Não pode ser 0 ou 1 quando o [Prédio escolar], [Sala(s) em outra escola], [Galpão/ rancho/ paiol/ barracão] e [Outros] no registro 10 forem 0",
      "Não pode ser 2 quando [Unidade de atendimento socioeducativo] no registro 10 for 0",
      "Não pode ser 3 quando [Unidade Prisional] no registro 10 for 0",
      "Não pode ser 1 quando [Tipo de mediação didático-pedagógica] for 2 ou 3"
     ],
     "dominio": {
      "0": "A turma não está em local de funcionamento diferenciado",
      "1": "Sala anexa",
      "2": "Unidade de atendimento socioeducativo",
      "3": "Unidade prisional"
     }
    },
    {
     "n": 22,
     "nome": "Turma de Educação Especial (classe especial)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Tipo de turma] for 6 ou 9, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 23,
     "nome": "Etapa agregada",
     "obg": "c",
     "tm": 3,
     "tipo": "selec",
     "regras": [
      "Deve ser uma etapa agregada da Tabela de Etapas, conforme regras do Tipo de turma x Etapa, quando [Tipo de turma] for 6 ou 9, senão deve ser nulo"
     ],
     "tabela": "Etapas"
    },
    {
     "n": 24,
     "nome": "Etapa",
     "obg": "c",
     "tm": 2,
     "tipo": "selec",
     "regras": [
      "Deve ser um código da Tabela de Etapas quando [Etapa agregada] for 301, 302, 303, 306 ou 308",
      "Deve ser um código da Tabela de Etapas quando [Formação geral básica (FGB)] for 1",
      "Deve ser um código de etapa de ensino permitida para a etapa agregada conforme Tabela de Etapas",
      "A correspondência entre [Tipo de mediação didático-pedagógica], [Tipo de turma] e [Etapa] deve estar de acordo com o Anexo 7",
      "Não pode ser 1, 2, 3 ou 56 quando [Local de funcionamento diferenciado da turma] for 2 ou 3",
      "Se não for 1, deve haver “Docente” ou “Docente titular - coordenador de tutoria (de módulo ou disciplina) – EAD” (campo 7 do registro 50 igual a 1 ou 5) vinculado a essa turma",
      "Não pode ser 1, 2, 3, 39, 40, 56, 64, 69, 70, 71 ou 72 quando [Tipo de turma] for 4 ou 9",
      "Deve ser 25, 26, 27, 28 ou 29 quando [Etapa agregada] for 304, [(Formação geral básica (FGB)] for 1, e [Itinerário de formação técnica e profissional (IFTP)] for 0",
      "Deve ser 35, 36, 37 ou 38 quando [Etapa agregada] for 305, e [Formação geral básica (FGB)] for 1",
      "Para informar o Curso técnico integrado (correspondente às antigas etapas de ensino 30, 31, 32, 33 e 34) deve ser preenchida a etapa agregada 304 ou 305. Além disso, a [Formação geral básica (FGB)], o [Itinerário de formação técnica e profissional (IFTP)] e o [Tipo do curso do itinerário de formação técnica e profissional] devem ser marcados com 1, e o [Código do curso técnico] com o código do respectivo curso"
     ],
     "tabela": "Etapas"
    },
    {
     "n": 25,
     "nome": "Código do eixo do curso de qualificação profissional [novo em 2026]",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Cursos da Educação Profissional quando [Etapa] for 67, 68, 73 ou 75, senão deve ser nulo"
     ],
     "tabela": "Cursos da Educação Profissional"
    },
    {
     "n": 26,
     "nome": "Código do curso",
     "obg": "c",
     "tm": 8,
     "tipo": "selec",
     "regras": [
      "Deve ser um código da Tabela de Cursos da Educação Profissional quando [Etapa] for 39, 40, 64 ou 74, senão deve ser nulo"
     ],
     "tabela": "Cursos da Educação Profissional"
    },
    {
     "n": 27,
     "nome": "Carga horária total (em horas) [novo em 2026]",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Esse campo é opcional, e só pode ser preenchido quando [Itinerário de formação técnica e profissional (IFTP) {20}] for 1, ou quando [Etapa {20}] for 39, 40, 67, 68, 73 ou 75. Quando preenchido, deve estar em conformidade com o Anexo 8"
     ]
    },
    {
     "n": 28,
     "nome": "Formas de organização da turma",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2, 3, 4 ou 5 quando [Etapa] não for 1, 2 e 3, senão deve ser nulo",
      "Quando preenchido, deve estar em conformidade com o Anexo 6"
     ],
     "dominio": {
      "1": "Série/Ano (séries anuais)",
      "2": "Períodos semestrais",
      "3": "Ciclo(s)",
      "4": "Grupos não seriados com base na idade ou competência",
      "5": "Módulos"
     }
    },
    {
     "n": 29,
     "nome": "Turma de Formação por Alternância (proposta pedagógica de formação por alternância: tempo-escola e tempo-comunidade)",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Deve ser 0 quando [Etapa] for 1, 2, 3, 14, 15, 16, 17, 18, ou 56"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 30,
     "nome": "Formação geral básica (FGB)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa agregada] for 304 ou 305, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 31,
     "nome": "Itinerário formativo de aprofundamento (IFA)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa agregada] for 304 ou 305, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 32,
     "nome": "Itinerário de formação técnica e profissional (IFTP)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa agregada] for 304 ou 305, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 33,
     "nome": "Linguagens e suas tecnologias",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Itinerário formativo de aprofundamento (IFA)] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 34,
     "nome": "Matemática e suas tecnologias",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Itinerário formativo de aprofundamento (IFA)] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 35,
     "nome": "Ciências da natureza e suas tecnologias",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Itinerário formativo de aprofundamento (IFA)] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 36,
     "nome": "Ciências humanas e sociais aplicadas",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Itinerário formativo de aprofundamento (IFA)] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 37,
     "nome": "Tipo do curso do itinerário de formação técnica e profissional",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1 ou 2 quando [Itinerário de formação técnica e profissional (IFTP)] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "1": "Curso técnico",
      "2": "Qualificação profissional técnica"
     }
    },
    {
     "n": 38,
     "nome": "Código do curso técnico",
     "obg": "c",
     "tm": 8,
     "tipo": "selec",
     "regras": [
      "Deve ser um código do curso de acordo com a Tabela de Cursos da Educação Profissional quando [Tipo do curso do itinerário de formação técnica e profissional] for 1, senão deve ser nulo"
     ],
     "tabela": "Cursos da Educação Profissional"
    },
    {
     "n": 39,
     "nome": "1. Química",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 40,
     "nome": "2. Física",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 41,
     "nome": "3. Matemática",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 42,
     "nome": "4. Biologia",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 43,
     "nome": "5. Ciências",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 44,
     "nome": "6. Língua/Literatura Portuguesa",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 45,
     "nome": "7. Língua/Literatura Estrangeira – Inglês",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 46,
     "nome": "8. Língua/Literatura Estrangeira – Espanhol",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 47,
     "nome": "9. Língua/Literatura Estrangeira – outra",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 48,
     "nome": "10. Arte (Educação Artística, Teatro, Dança, Música, Artes Plásticas e outras)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 49,
     "nome": "11. Educação Física",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 50,
     "nome": "12. História",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 51,
     "nome": "13. Geografia",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 52,
     "nome": "14. Filosofia",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 53,
     "nome": "16. Informática/ Computação",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 54,
     "nome": "17. Áreas do conhecimento profissionalizantes",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 55,
     "nome": "23. Libras",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 56,
     "nome": "25. Áreas do conhecimento pedagógicas",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 57,
     "nome": "26. Ensino Religioso",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 58,
     "nome": "27. Língua Indígena",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 59,
     "nome": "28. Estudos Sociais",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 60,
     "nome": "29. Sociologia",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 61,
     "nome": "30. Língua/Literatura Estrangeira – Francês",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 62,
     "nome": "31. Língua Portuguesa como Segunda Língua",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 63,
     "nome": "32. Estágio curricular supervisionado",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 64,
     "nome": "33. Projeto de vida",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 65,
     "nome": "99. Outras áreas do conhecimento",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Etapa] não for 1, 2 ou 3, senão deve ser nulo",
      "Para ser 1 deve ser compatível com a [Etapa] informada, conforme a Tabela de Regras de Áreas do Conhecimento",
      "Quando for 1 e [Tipo de mediação didático-pedagógica] for 3, deve haver um docente vinculado nessa área do conhecimento no registro 50"
     ],
     "dominio": {
      "0": "Não oferece",
      "1": "Oferece"
     }
    },
    {
     "n": 66,
     "nome": "Turma de Educação Bilíngue de Surdos (classe bilíngue de surdos)",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    }
   ],
   "grupos": [
    {
     "campos": "7 a 13",
     "nome": "Dias da semana e horários de funcionamento da turma",
     "regra": "Pelo menos um dos campos de 7 a 13 deve ser preenchido quando [Tipo de mediação didático-pedagógica] for 1"
    },
    {
     "campos": "15 a 20",
     "nome": "Tipo de atividade complementar",
     "regra": "Pelo menos um dos campos de 15 a 20 deve ser preenchido quando [Tipo de turma] for 4 ou 9"
    },
    {
     "campos": "30 a 32",
     "nome": "Organização curricular da turma",
     "regra": "Pelo menos um dos campos de 30 a 32 deve ser 1 quando [Etapa agregada] for 304 ou 305"
    },
    {
     "campos": "33 a 36",
     "nome": "Área(s) do itinerário formativo",
     "regra": "Pelo menos um dos campos de 33 a 36 deve ser 1 quando [Itinerário formativo de aprofundamento (IFA)] for 1"
    },
    {
     "campos": "39 a 65",
     "nome": "Áreas do conhecimento/componentes curriculares",
     "regra": "Pelo menos um dos campos de 39 a 65 deve ser 1 quando [Etapa] não for 1, 2, 3, ou nulo, senão todos devem ser nulos"
    }
   ]
  },
  {
   "tipo": "30",
   "descricao": "Pessoa física",
   "campos": [
    {
     "n": 1,
     "nome": "Tipo de registro",
     "obg": "s",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser preenchido com 30"
     ]
    },
    {
     "n": 2,
     "nome": "Código de escola - Inep",
     "obg": "s",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Deve ser igual a [Código de escola - Inep] do registro 00 antecedente"
     ]
    },
    {
     "n": 3,
     "nome": "Código da pessoa física no sistema próprio",
     "obg": "s",
     "tm": 20,
     "tipo": "alfa",
     "regras": [
      "Deve ser um código exclusivo com até 20 caracteres (não deve haver mais de um pessoa por escola com mesmo código)",
      "Deve haver pelo menos um vínculo seja de gestor (40), professor (50) ou aluno (60)"
     ]
    },
    {
     "n": 4,
     "nome": "Identificação única (Inep)",
     "obg": "n",
     "tm": 12,
     "tipo": "num",
     "regras": [
      "Quando preenchido, deve ser um código exclusivo de 12 caracteres numéricos (não deve haver mais de uma pessoa por escola com mesmo código)",
      "Não pode ser o código de uma pessoa falecida, quando preenchido, deve ser o código de uma pessoa existente na base de dados ou excluída no processo de deduplicação"
     ]
    },
    {
     "n": 5,
     "nome": "Número do CPF",
     "obg": "c",
     "tm": 11,
     "tipo": "num",
     "regras": [
      "É obrigatório quando: 1) houver vínculo no registro 40; 2) houver vínculo no registro 50 e [Nacionalidade] for 1 ou 2; 3) houver vínculo no registro 60 nas etapas 67, 69, 70, 71, 72, 73 ou 74 É opcional nos outros casos, porém se não informado, o CPF nunca será apagado do banco do Inep",
      "Deve ser um número de CPF válido de 11 caracteres numéricos e exclusivo na escola atual (será considerada outra pessoa quem tiver a Identificação única diferente, ou então, no caso de aluno que for enviado sem ID, quem tiver o nome completo, a data de nascimento ou a filiação 1 diferente)",
      "Quando não preenchido, mas houver CPF na base do Inep, este dado não será atualizado, nem o [Nome completo], a [Data de nascimento], a [Filiação], a [Filiação1] e a [Filiação 2]",
      "Quando preenchido, não deve ter status (na base da RF) de: 1-Cancelada por encerramento de espólio) 3-Cancelada por óbito sem espólio 5-Cancelado por multiplicidade 8-Nulo 9-Cancelado de ofício"
     ]
    },
    {
     "n": 6,
     "nome": "Nome completo",
     "obg": "s",
     "tm": 100,
     "tipo": "alfa",
     "regras": [
      "Quando [Número do CPF] for nulo deve: 1) ter até 100 caracteres alfabéticos; 2) ter mais de uma palavra; 3) ter mais de um caractere em cada uma das duas primeiras palavras; 4) não ter mais de quatro caracteres iguais em sequência;",
      "Quando [Número do CPF] for preenchido (ou quando for encontrado na base do Inep), deve ser igual ao registrado na base da RF"
     ]
    },
    {
     "n": 7,
     "nome": "Data de nascimento",
     "obg": "s",
     "tm": 10,
     "tipo": "data",
     "regras": [
      "Deve ser preenchido com uma data válida no formato dd/mm/aaaa, igual ou anterior ao Dia Nacional do Censo Escolar",
      "Deve ser compatível com as idades permitidas no Anexo 3. Para o cálculo da idade, considera-se o ano corrente menos o ano de nascimento",
      "Quando [Número do CPF] for preenchido (ou quando for encontrado na base do Inep), deve ser igual ao registrado na base da RF"
     ]
    },
    {
     "n": 8,
     "nome": "Filiação",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Quando for 0, [Filiação 1] e [Filiação 2] devem ser nulos",
      "Quando [Número do CPF] for preenchido (ou quando for encontrado na base do Inep), deve ser igual ao registrado na base da RF"
     ],
     "dominio": {
      "0": "Não declarado/Ignorado",
      "1": "Filiação 1 e/ou Filiação 2"
     }
    },
    {
     "n": 9,
     "nome": "Filiação 1 (preferencialmente o nome da mãe)",
     "obg": "c",
     "tm": 100,
     "tipo": "alfa",
     "regras": [
      "Quando [Número do CPF] for nulo, [Filiação] for 1, e [Filiação 2] for nulo deve: 1) ter até 100 caracteres alfabéticos; 2) ter mais de uma palavra; 3) ter mais de um caractere em cada uma das duas primeiras palavras; 4) não ter mais de quatro caracteres iguais em sequência;",
      "Quando [Número do CPF] for preenchido (ou quando for encontrado na base do Inep), deve ser igual ao registrado na base da RF"
     ]
    },
    {
     "n": 10,
     "nome": "Filiação 2 (preferencialmente o nome do pai)",
     "obg": "c",
     "tm": 100,
     "tipo": "alfa",
     "regras": [
      "Quando [Número do CPF] for nulo, [Filiação] for 1, e [Filiação 1] for nulo deve: 1) ter até 100 caracteres alfabéticos; 2) ter mais de uma palavra; 3) ter mais de um caractere em cada uma das duas primeiras palavras; 4) não ter mais de quatro caracteres iguais em sequência; 5) ser diferente de [Filiação 1]",
      "Quando [Número do CPF] for preenchido (ou quando for encontrado na base do Inep), deve ser igual ao registrado na base da RF"
     ]
    },
    {
     "n": 11,
     "nome": "Sexo",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1 ou 2"
     ],
     "dominio": {
      "1": "Masculino",
      "2": "Feminino"
     }
    },
    {
     "n": 12,
     "nome": "Cor/Raça",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0, 1, 2, 3, 4 ou 5"
     ],
     "dominio": {
      "0": "Não Declarada",
      "1": "Branca",
      "2": "Preta",
      "3": "Parda",
      "4": "Amarela",
      "5": "Indígena"
     }
    },
    {
     "n": 13,
     "nome": "Povo indígena",
     "obg": "c",
     "tm": 3,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Povos Indígenas quando [Cor/Raça] for 5, senão deve ser nulo"
     ],
     "tabela": "Povos Indígenas"
    },
    {
     "n": 14,
     "nome": "Nacionalidade",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2 ou 3"
     ],
     "dominio": {
      "1": "Brasileira",
      "2": "Brasileira - nascido no Exterior ou Naturalizado",
      "3": "Estrangeira"
     }
    },
    {
     "n": 15,
     "nome": "País de nacionalidade",
     "obg": "s",
     "tm": 3,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Países",
      "Deve ser 76 quando [Nacionalidade] for 1 ou 2, senão deve ser outro código"
     ],
     "tabela": "Países"
    },
    {
     "n": 16,
     "nome": "Município de nascimento",
     "obg": "c",
     "tm": 7,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Municípios, quando [Nacionalidade] for 1, senão deve ser nulo"
     ],
     "tabela": "Municípios"
    },
    {
     "n": 17,
     "nome": "Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1",
      "Deve ser 1 quando houver vínculo no registro 60 em Classe Especial ou AEE",
      "Não é possível alterar de 1 para 0 via Migração  (não será realizada qualquer ação nos campos de 17 a 28 quando não houver vínculo no registro 60)"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 18,
     "nome": "Cegueira",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 19,
     "nome": "Baixa visão",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 20,
     "nome": "Visão monocular",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 21,
     "nome": "Surdez",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 22,
     "nome": "Deficiência auditiva",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 23,
     "nome": "Surdocegueira",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 24,
     "nome": "Deficiência física",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 25,
     "nome": "Deficiência intelectual",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 26,
     "nome": "Deficiência múltipla",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] for 1, senão deve ser nulo",
      "Não pode ser 1 a menos que haja mais de uma deficiência informada com 1 nos campos 18 a 25"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 27,
     "nome": "Transtorno do espectro autista",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 28,
     "nome": "Altas habilidades/ superdotação",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 29,
     "nome": "Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando houver vínculo no registro 60, senão deve ser nulo",
      "Não é possível alterar de 1 para 0 via Migração (não será realizada qualquer ação nos campos de 29 a 35 quando não houver vínculo no registro 60)"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 30,
     "nome": "Discalculia ou outro transtorno da matemática e raciocínio lógico",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve 0 ou 1 quando [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 31,
     "nome": "Disgrafia, Disortografia ou outro transtorno da escrita e ortografia",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve 0 ou 1 quando [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 32,
     "nome": "Dislalia ou outro transtorno da linguagem e comunicação",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve 0 ou 1 quando [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 33,
     "nome": "Dislexia",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve 0 ou 1 quando [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 34,
     "nome": "Transtorno do Déficit de Atenção com Hiperatividade (TDAH)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve 0 ou 1 quando [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 35,
     "nome": "Transtorno do Processamento Auditivo Central (TPAC)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve 0 ou 1 quando [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 36,
     "nome": "Auxílio ledor",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 37,
     "nome": "Auxílio transcrição",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo",
      "Se [Cegueira] ou [Surdocegueira] forem 1, o campo atual só pode ser 1 quando pelo menos mais um dos campos de 36 a 48 forem 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 38,
     "nome": "Guia-Intérprete",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 39,
     "nome": "Tradutor-Intérprete de Libras",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 40,
     "nome": "Leitura Labial",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 41,
     "nome": "Prova Ampliada (Fonte 18)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 42,
     "nome": "Prova superampliada (Fonte 24)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo",
      "Não pode ser 1 quando [Prova Ampliada (Fonte 18)] for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 43,
     "nome": "CD com áudio para deficiente visual",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 44,
     "nome": "Prova de Língua Portuguesa como Segunda Língua para surdos e deficientes auditivos",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 45,
     "nome": "Prova em Vídeo em Libras",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 46,
     "nome": "Material didático em Braille",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 47,
     "nome": "Prova em Braille",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 48,
     "nome": "Tempo adicional",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 49,
     "nome": "Nenhum",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual, senão deve ser nulo",
      "Não pode ser 1 quando qualquer dos campos antecedentes (do grupo) for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 50,
     "nome": "Número da matrícula da certidão de nascimento (certidão nova)",
     "obg": "c",
     "tm": 32,
     "tipo": "alfa",
     "regras": [
      "Só pode ser preenchido quando houver vínculo no registro 60, na escola atual, senão deve ser nulo",
      "Quando preenchido, deve ser uma matrícula válida para certidão de nascimento, contendo 30 caracteres numéricos, e mais 2 numéricos ou \"XX\"",
      "O ano de registro deve estar entre o ano em [Data de nascimento] e o ano corrente",
      "Este dado não será excluído da base do Inep via migração quando for nulo",
      "Não pode ser informado para outro aluno"
     ],
     "dominio": {
      "0": "9 A-Z"
     }
    },
    {
     "n": 51,
     "nome": "País de residência",
     "obg": "c",
     "tm": 3,
     "tipo": "selec",
     "regras": [
      "Deve ser 32, 68, 76, 170, 328, 254, 600, 604, 740, 858 ou 862 quando houver vínculo no registro 60, na escola atual, é opcional quando não houver vínculo no registro 60, na escola atual"
     ],
     "dominio": {
      "32": "Argentina",
      "68": "Bolívia",
      "76": "Brasil",
      "170": "Colômbia",
      "328": "Guiana",
      "254": "Guiana Francesa",
      "600": "Paraguai",
      "604": "Peru",
      "740": "Suriname",
      "858": "Uruguai",
      "862": "Venezuela"
     }
    },
    {
     "n": 52,
     "nome": "CEP",
     "obg": "c",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Quando [País de residência] for 76 e o CEP foi informado deve ser um CEP válido da base do DNE e quando [País de residência] não for 76, deve ser nulo."
     ]
    },
    {
     "n": 53,
     "nome": "Município de residência",
     "obg": "c",
     "tm": 7,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Municípios, de acordo e quando [CEP] for preenchido"
     ],
     "tabela": "Municípios"
    },
    {
     "n": 54,
     "nome": "Localização/ Zona de residência",
     "obg": "n",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1 ou 2 quando [País de residência] for 76, senão deve ser nulo",
      "Este dado só pode ser alterado quando a pessoa tiver vínculo 60 exclusivamente com a escola atual"
     ],
     "dominio": {
      "1": "Urbana",
      "2": "Rural"
     }
    },
    {
     "n": 55,
     "nome": "Localização diferenciada de residência",
     "obg": "n",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando [País de residência] for 76, pode ser 1, 2, 3, 7 ou 8, senão deve ser nulo",
      "Não pode ser 1 quando [Localização/ Zona de residência] for 1"
     ],
     "dominio": {
      "1": "Área de assentamento",
      "2": "Terra indígena",
      "3": "Comunidade quilombola",
      "7": "Não está em área de localização diferenciada",
      "8": "Área onde se localizam povos e comunidades tradicionais"
     }
    },
    {
     "n": 56,
     "nome": "Maior nível de escolaridade concluído",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2, 6 ou 7 quando houver vínculo no registro 40 ou 50, senão deve ser nulo",
      "Quando houver alteração de 6 para outra opção, os campos de 57 a 66 não serão alterados na base do Inep"
     ],
     "dominio": {
      "1": "Não concluiu o ensino fundamental",
      "2": "Ensino fundamental",
      "7": "Ensino médio",
      "6": "Educação superior"
     }
    },
    {
     "n": 57,
     "nome": "Tipo de ensino médio cursado",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2, 3 ou 4 quando [Maior nível de escolaridade concluída] for 6 ou 7, senão deve ser nulo"
     ],
     "dominio": {
      "1": "Formação geral",
      "2": "Modalidade normal (magistério)",
      "3": "Curso técnico",
      "4": "Magistério indígena - modalidade normal"
     }
    },
    {
     "n": 58,
     "nome": "Código do Curso 1",
     "obg": "c",
     "tm": 8,
     "tipo": "alfa",
     "regras": [
      "Deve ser um código da Tabela de Cursos de Formação Superior quando [Maior nível de escolaridade concluída] for 6, senão deve ser nulo"
     ],
     "tabela": "Cursos de Formação Superior"
    },
    {
     "n": 59,
     "nome": "Ano de Conclusão 1",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Quando [Código do Curso 1] for preenchido, deve ser um ano no formato aaaa, entre o ano de [Data de Nascimento] + 1 e 2026, não pode ser menor que 1940, senão deve ser nulo"
     ]
    },
    {
     "n": 60,
     "nome": "Instituição de educação superior 1",
     "obg": "c",
     "tm": 7,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de IES quando [Código do Curso 1] for preenchido, senão deve ser nulo"
     ],
     "tabela": "IES"
    },
    {
     "n": 61,
     "nome": "Código do Curso 2",
     "obg": "c",
     "tm": 8,
     "tipo": "alfa",
     "regras": [
      "Quando preenchido, deve ser um código da Tabela de Cursos de Formação Superior, diferente de [Código do Curso 1], quando [Maior nível de escolaridade concluída] for 6, senão deve ser nulo"
     ],
     "tabela": "Cursos de Formação Superior"
    },
    {
     "n": 62,
     "nome": "Ano de Conclusão 2",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Quando [Código do Curso 2] for preenchido, deve ser um ano no formato aaaa, entre o ano de [Data de Nascimento] + 1 e 2026, não pode ser menor que 1940, senão deve ser nulo"
     ]
    },
    {
     "n": 63,
     "nome": "Instituição de educação superior 2",
     "obg": "c",
     "tm": 7,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de IES quando [Código do Curso 1] for preenchido, senão deve ser nulo"
     ],
     "tabela": "IES"
    },
    {
     "n": 64,
     "nome": "Código do Curso 3",
     "obg": "c",
     "tm": 8,
     "tipo": "alfa",
     "regras": [
      "Quando preenchido, deve ser um código da Tabela de Cursos de Formação Superior, diferente de [Código do Curso 1] e de [Código do Curso 2], quando [Maior nível de escolaridade concluída] for 6, senão deve ser nulo"
     ],
     "tabela": "Cursos de Formação Superior"
    },
    {
     "n": 65,
     "nome": "Ano de Conclusão 3",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Quando [Código do Curso 3] for preenchido, deve ser um ano no formato aaaa, entre o ano de [Data de Nascimento] + 1 e 2026, não pode ser menor que 1940, senão deve ser nulo"
     ]
    },
    {
     "n": 66,
     "nome": "Instituição de educação superior 3",
     "obg": "c",
     "tm": 7,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de IES quando [Código do Curso 1] for preenchido, senão deve ser nulo"
     ],
     "tabela": "IES"
    },
    {
     "n": 67,
     "nome": "Área do conhecimento/ componentes curriculares 1",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Quando preenchido, deve ser um código da Tabela de Áreas do Conhecimento, diferente de 32 e 99"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 68,
     "nome": "Área do conhecimento/ componentes curriculares 2",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Quando preenchido, deve ser um código da Tabela de Áreas do Conhecimento, diferente de 32, 99 e de [Área do conhecimento/ componentes curriculares 1]"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 69,
     "nome": "Área do conhecimento/ componentes curriculares 3",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Quando preenchido, deve ser um código da Tabela de Áreas do Conhecimento, diferente de 32, 99 e de [Área do conhecimento/ componentes curriculares 1] e  [Área do conhecimento/ componentes curriculares 2]"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 70,
     "nome": "Tipo de pós-graduação 1",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 1, 2 ou 3"
     ],
     "dominio": {
      "1": "Especialização",
      "2": "Mestrado",
      "3": "Doutorado"
     }
    },
    {
     "n": 71,
     "nome": "Área da pós-graduação 1",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Área de Pós-graduação quando [Tipo de pós-graduação 1] for preenchido, senão deve ser nulo"
     ],
     "tabela": "Área de Pós-graduação"
    },
    {
     "n": 72,
     "nome": "Ano de conclusão da pós-graduação 1",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser um ano no formato aaaa, não anterior ao menor dos anos em [Ano de Conclusão 1, 2 e 3], quando [Área da pós-graduação 1] for preenchido, senão deve ser nulo"
     ]
    },
    {
     "n": 73,
     "nome": "Tipo de pós-graduação 2",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 1, 2 ou 3"
     ],
     "dominio": {
      "1": "Especialização",
      "2": "Mestrado",
      "3": "Doutorado"
     }
    },
    {
     "n": 74,
     "nome": "Área da pós-graduação 2",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Área de Pós-graduação quando [Tipo de pós-graduação 2] for preenchido, senão deve ser nulo"
     ],
     "tabela": "Área de Pós-graduação"
    },
    {
     "n": 75,
     "nome": "Ano de conclusão da pós-graduação 2",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser um ano no formato aaaa, não anterior ao menor dos anos em [Ano de Conclusão 1, 2 e 3], quando [Área da pós-graduação 2] for preenchido, senão deve ser nulo"
     ]
    },
    {
     "n": 76,
     "nome": "Tipo de pós-graduação 3",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 1, 2 ou 3"
     ],
     "dominio": {
      "1": "Especialização",
      "2": "Mestrado",
      "3": "Doutorado"
     }
    },
    {
     "n": 77,
     "nome": "Área da pós-graduação 3",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Área de Pós-graduação quando [Tipo de pós-graduação 3] for preenchido, senão deve ser nulo"
     ],
     "tabela": "Área de Pós-graduação"
    },
    {
     "n": 78,
     "nome": "Ano de conclusão da pós-graduação 3",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser um ano no formato aaaa, não anterior ao menor dos anos em [Ano de Conclusão 1, 2 e 3], quando [Área da pós-graduação 3] for preenchido, senão deve ser nulo"
     ]
    },
    {
     "n": 79,
     "nome": "Tipo de pós-graduação 4",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 1, 2 ou 3"
     ],
     "dominio": {
      "1": "Especialização",
      "2": "Mestrado",
      "3": "Doutorado"
     }
    },
    {
     "n": 80,
     "nome": "Área da pós-graduação 4",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Área de Pós-graduação quando [Tipo de pós-graduação 4] for preenchido, senão deve ser nulo"
     ],
     "tabela": "Área de Pós-graduação"
    },
    {
     "n": 81,
     "nome": "Ano de conclusão da pós-graduação 4",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser um ano no formato aaaa, não anterior ao menor dos anos em [Ano de Conclusão 1, 2 e 3], quando [Área da pós-graduação 4] for preenchido, senão deve ser nulo"
     ]
    },
    {
     "n": 82,
     "nome": "Nível de pós-graduação 5",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 1, 2 ou 3"
     ],
     "dominio": {
      "1": "Especialização",
      "2": "Mestrado",
      "3": "Doutorado"
     }
    },
    {
     "n": 83,
     "nome": "Área da pós-graduação 5",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Área de Pós-graduação quando [Tipo de pós-graduação 5] for preenchido, senão deve ser nulo"
     ],
     "tabela": "Área de Pós-graduação"
    },
    {
     "n": 84,
     "nome": "Ano de conclusão da pós-graduação 5",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser um ano no formato aaaa, não anterior ao menor dos anos em [Ano de Conclusão 1, 2 e 3], quando [Área da pós-graduação 5] for preenchido, senão deve ser nulo"
     ]
    },
    {
     "n": 85,
     "nome": "Tipo de pós-graduação 6",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 1, 2 ou 3"
     ],
     "dominio": {
      "1": "Especialização",
      "2": "Mestrado",
      "3": "Doutorado"
     }
    },
    {
     "n": 86,
     "nome": "Área da pós-graduação 6",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser um código da Tabela de Área de Pós-graduação quando [Tipo de pós-graduação 6] for preenchido, senão deve ser nulo"
     ],
     "tabela": "Área de Pós-graduação"
    },
    {
     "n": 87,
     "nome": "Ano de conclusão da pós-graduação 6",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Deve ser um ano no formato aaaa, não anterior ao menor dos anos em [Ano de Conclusão 1, 2 e 3], quando [Área da pós-graduação 6] for preenchido, senão deve ser nulo"
     ]
    },
    {
     "n": 88,
     "nome": "Não tem pós-graduação concluída",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Pode ser 1 somente quando não tiver sido informada nenhuma pós-graduação concluída",
      "Caso este campo seja preenchido com 1, as informações de pós-graduações concluídas na base de dados do Inep não serão alteradas ou apagadas"
     ],
     "dominio": {
      "1": "Sim"
     }
    },
    {
     "n": 89,
     "nome": "Creche (0 a 3 anos)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 90,
     "nome": "Pré-escola (4 e 5 anos)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 91,
     "nome": "Alfabetização [novo em 2026]",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 92,
     "nome": "Anos iniciais do ensino fundamental",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 93,
     "nome": "Anos finais do ensino fundamental",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 94,
     "nome": "Ensino médio",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 95,
     "nome": "Educação de jovens e adultos",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 96,
     "nome": "Educação especial",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 97,
     "nome": "Educação Indígena",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 98,
     "nome": "Educação do campo",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 99,
     "nome": "Educação ambiental",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 100,
     "nome": "Educação em direitos humanos",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 101,
     "nome": "Educação bilíngue de surdos",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 102,
     "nome": "Educação e Tecnologia de Informação e Comunicação (TIC)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 103,
     "nome": "Educação integral em tempo integral [novo em 2026]",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 104,
     "nome": "Gênero e diversidade sexual",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 105,
     "nome": "Direitos de criança e adolescente",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 106,
     "nome": "Educação para as relações étnico-raciais e História e cultura afro-brasileira e africana",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 107,
     "nome": "Gestão Escolar",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 108,
     "nome": "Outros",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 109,
     "nome": "Nenhum",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Quando preenchido, deve ser 0 ou 1",
      "Não pode ser 1 quando qualquer dos campos antecedentes (do grupo) for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 110,
     "nome": "Endereço Eletrônico (e-mail)",
     "obg": "n",
     "tm": 100,
     "tipo": "email",
     "regras": [
      "Deve ser preenchido quando a pessoa tiver vínculo no registro 40 da escola atual, senão deve ser nulo",
      "Regra de validação de e-mail : not REGEXP_LIKE (tx_contato, \"/^[-A-Z0-9~!$%^&*_=+}{\\'?]+(\\.[-A-Z0-9~!$%^&*_=+}{\\'?]+)*@([A-Z0-9_][-A-Z0-9_]*(\\.[-A-Z0-9_]+)*\\.(AERO|ARPA|BIZ|COM|COOP|EDU|GOV|INFO|INT|MIL|MUSEUM|NAME|NET|ORG|PRO|TRAVEL|MOBI|[A-Z][A-Z])|([0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}))(:[0-9]{1,5})?$/i\"",
      "Este dado não será alterado na base do Inep via Migração. Se for diferente dos emails já registrados, será feita a inclusão de novo email na base"
     ]
    }
   ],
   "grupos": [
    {
     "campos": "18 a 28",
     "nome": "Tipo de deficiência, transtorno do espectro autista e altas habilidades ou superdotação",
     "regra": "Pelo menos um dos campos de 18 a 28 deve ser 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] for 1"
    },
    {
     "campos": "30 a 35",
     "nome": "Tipo de transtorno que impacta o desenvolvimento da aprendizagem",
     "regra": "Pelo menos um dos campos de 30 a 35 deve ser 1 quando [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] for 1"
    },
    {
     "campos": "36 a 49",
     "nome": "Recursos para uso do(a) aluno(a) em sala de aula e para participação em avaliações do Inep (Saeb)",
     "regra": "Pelo menos um dos campos de 36 a 49 deve ser 1 quando [Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação] ou [Pessoa física com transtorno que impacta o desenvolvimento da aprendizagem] forem 1 e houver vínculo no registro 60, na escola atual"
    },
    {
     "campos": "67 a 69",
     "nome": "Formação/Complementação pedagógica",
     "regra": "Os campos de 67 a 69 só podem ser preenchidos quando [Maior nível de escolaridade concluída] for 6 e houver vínculo no registro 50, na escola atual, senão devem ser nulos"
    },
    {
     "campos": "70 a 88",
     "nome": "Pós-Graduações concluídas",
     "regra": "Quando [Maior nível de escolaridade concluída] for 6, deve ser informada uma ou mais pós-graduações concluídas ou que não tem pós-graduação concluída, senão deve ser nulo"
    },
    {
     "campos": "89 a 109",
     "nome": "Outros cursos específicos (Formação continuada com mínimo de 80 horas)",
     "regra": "Pelo menos um dos campos de 89 a 109 deve ser 1 quando houver vínculo no registro 40 ou 50, senão devem ser nulos"
    }
   ]
  },
  {
   "tipo": "40",
   "descricao": "Gestor escolar",
   "campos": [
    {
     "n": 1,
     "nome": "Tipo de registro",
     "obg": "s",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser preenchido com 40"
     ]
    },
    {
     "n": 2,
     "nome": "Código de escola - Inep",
     "obg": "s",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Deve ser igual a [Código de escola - Inep] do registro 00 antecedente"
     ]
    },
    {
     "n": 3,
     "nome": "Código da pessoa física no sistema próprio",
     "obg": "s",
     "tm": 20,
     "tipo": "alfa",
     "regras": [
      "Deve ser um código informado no [Código da pessoa física no sistema próprio] do registro 30, nessa escola",
      "A pessoa física não pode ter dois vínculos na mesma escola como gestor escolar (dois registros 40 com o mesmo código da pessoa física no sistema próprio)"
     ]
    },
    {
     "n": 4,
     "nome": "Identificação única (Inep)",
     "obg": "n",
     "tm": 12,
     "tipo": "num",
     "regras": [
      "Deve ser igual a [Identificação única (Inep)] do registro 30 correspondente. A correspondência entre os registros 30 e 40 é feita através de [Código da pessoa física no sistema próprio]"
     ]
    },
    {
     "n": 5,
     "nome": "Cargo",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1 ou 2"
     ],
     "dominio": {
      "1": "Diretor(a)",
      "2": "Outro Cargo"
     }
    },
    {
     "n": 6,
     "nome": "Critério de acesso ao cargo/função",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2, 3, 4, 5, 6 ou 7 quando [Cargo] for 1 e [Situação de funcionamento {00}] for 1, senão deve ser nulo",
      "Não pode ser 1 quando [Dependência administrativa {00}] for 1, 2 ou 3",
      "Não pode ser 4, 5 ou 6 quando [Dependência administrativa {00}] for 4"
     ],
     "dominio": {
      "1": "Ser proprietário(a) ou sócio(a)-proprietário(a) da escola",
      "2": "Exclusivamente por indicação/escolha da gestão",
      "3": "Processo seletivo qualificado e escolha/nomeação da gestão",
      "4": "Concurso público específico para o cargo de gestor escolar",
      "5": "Exclusivamente por processo eleitoral com a participação da comunidade escolar",
      "6": "Processo seletivo qualificado e eleição com a participação da comunidade escolar",
      "7": "Outros"
     }
    },
    {
     "n": 7,
     "nome": "Situação Funcional/ Regime de contratação/Tipo de vínculo",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2, 3 ou 4 quando [Cargo] for 1, [Situação de funcionamento {00}] for 1 e [Dependência administrativa) for 1, 2 ou 3, senão deve ser nulo"
     ],
     "dominio": {
      "1": "Concursado/efetivo/estável",
      "2": "Contrato temporário",
      "3": "Contrato terceirizado",
      "4": "Contrato CLT"
     }
    }
   ],
   "grupos": []
  },
  {
   "tipo": "50",
   "descricao": "Profissional escolar em sala de aula",
   "campos": [
    {
     "n": 1,
     "nome": "Tipo de registro",
     "obg": "s",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser preenchido com 50"
     ]
    },
    {
     "n": 2,
     "nome": "Código de escola - Inep",
     "obg": "s",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Deve ser igual a [Código de escola - Inep] do registro 00 antecedente"
     ]
    },
    {
     "n": 3,
     "nome": "Código da pessoa física no sistema próprio",
     "obg": "s",
     "tm": 20,
     "tipo": "alfa",
     "regras": [
      "Deve ser um código informado no [Código da pessoa física no sistema próprio] do registro 30, nessa escola"
     ]
    },
    {
     "n": 4,
     "nome": "Identificação única (Inep)",
     "obg": "n",
     "tm": 12,
     "tipo": "num",
     "regras": [
      "Deve ser igual a [Identificação única (Inep)] do registro 30 correspondente. A correspondência entre os registros 30 e 50 é feita através de [Código da pessoa física no sistema próprio]"
     ]
    },
    {
     "n": 5,
     "nome": "Código da Turma na Entidade/Escola",
     "obg": "s",
     "tm": 20,
     "tipo": "alfa",
     "regras": [
      "Deve ser um código informado no [Código da Turma na Entidade/Escola] de algum registro 20 dessa escola",
      "Não pode ser um código de  turma em que o profissional tenha vínculo de aluno (isto é, a pessoa não pode ser profissional e aluno na mesma turma)"
     ]
    },
    {
     "n": 6,
     "nome": "Código da turma no INEP",
     "obg": "n",
     "tm": 0,
     "tipo": "alfa",
     "regras": [
      "Deve ser nulo (esse campo é usado somente na Exportação)"
     ]
    },
    {
     "n": 7,
     "nome": "Função que exerce na turma",
     "obg": "s",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2, 3, 4, 5, 6, 7, 8, ou 9",
      "Não pode ser 1, 2 , 3, 4, 7 ou 8 quando [Tipo de mediação didático-pedagógica {20}] for 3",
      "Só pode ser 2 quando [Tipo de turma {20}] for 6 ou 9",
      "Só pode ser 3 quando [Tipo de turma {20}] for 4 ou 9",
      "Só pode ser 5 ou 6 quando [Tipo de mediação didático-pedagógica {20}] for 3",
      "Só pode ser 9 quando [Itinerário de formação técnica e profissional (IFTP) {20}] for 1  e [Etapa] for 39, 40, 73, 74, 64, 67 ou 68",
      "Nenhuma turma pode ter apenas vínculo(s) com Tradutor(es)-Intérprete(s) de Libras ou Docente(s) tutor(es) - Auxiliar(es) (de módulo ou disciplina) - EAD",
      "Se for preenchido com 4, deve haver aluno ou outro profissional informado com \"surdez\", \"deficiência auditiva\" ou \"surdocegueira\" vinculado nesta turma"
     ],
     "dominio": {
      "1": "Docente",
      "2": "Auxiliar/assistente educacional",
      "3": "Profissional/monitor de atividade complementar",
      "4": "Tradutor e Intérprete de Libras",
      "5": "Docente titular - coordenador de tutoria (de módulo ou disciplina) - EAD",
      "6": "Docente tutor - auxiliar (de módulo ou disciplina) - EAD",
      "7": "Guia-Intérprete",
      "8": "Profissional de apoio escolar para aluno(a)s com deficiência (Lei 13.146/2015)",
      "9": "Instrutor da Educação Profissional"
     }
    },
    {
     "n": 8,
     "nome": "Situação funcional/regime de contratação/tipo de vínculo",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2, 3 ou 4 quando [Função que exerce na turma] for 1, 5 ou 6 e [Dependência administrativa {00}] for 1, 2 ou 3, senão deve ser nulo"
     ],
     "dominio": {
      "1": "Concursado/efetivo/estável",
      "2": "Contrato temporário",
      "3": "Contrato terceirizado",
      "4": "Contrato CLT"
     }
    },
    {
     "n": 9,
     "nome": "Código 1",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se [Função que exerce na turma] for 1 ou 5 (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 10,
     "nome": "Código 2",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 11,
     "nome": "Código 3",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 12,
     "nome": "Código 4",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 13,
     "nome": "Código 5",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 14,
     "nome": "Código 6",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 15,
     "nome": "Código 7",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 16,
     "nome": "Código 8",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 17,
     "nome": "Código 9",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 18,
     "nome": "Código 10",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 19,
     "nome": "Código 11",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 20,
     "nome": "Código 12",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 21,
     "nome": "Código 13",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 22,
     "nome": "Código 14",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 23,
     "nome": "Código 15",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 24,
     "nome": "Código 16",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 25,
     "nome": "Código 17",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 26,
     "nome": "Código 18",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 27,
     "nome": "Código 19",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 28,
     "nome": "Código 20",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 29,
     "nome": "Código 21",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 30,
     "nome": "Código 22",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 31,
     "nome": "Código 23",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 32,
     "nome": "Código 24",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 33,
     "nome": "Código 25",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Só pode ser preenchido se o [Código] antecedente não for nulo (quando preenchido, deve ser um código informado como 1 no respectivo registro 20), senão deve ser nulo"
     ],
     "tabela": "Áreas do Conhecimento"
    },
    {
     "n": 34,
     "nome": "Linguagens e suas tecnologias",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Função que exerce na turma] for 1 ou 5, e [Formação geral básica (FGB) {20}] e [Itinerário formativo de aprofundamento (IFA) {20} forem 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 35,
     "nome": "Matemática e suas tecnologias",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Função que exerce na turma] for 1 ou 5, e [Formação geral básica (FGB) {20}] e [Itinerário formativo de aprofundamento (IFA) {20} forem 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 36,
     "nome": "Ciências da natureza e suas tecnologias",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Função que exerce na turma] for 1 ou 5, e [Formação geral básica (FGB) {20}] e [Itinerário formativo de aprofundamento (IFA) {20} forem 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 37,
     "nome": "Ciências humanas e sociais aplicadas",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Função que exerce na turma] for 1 ou 5, e [Formação geral básica (FGB) {20}] e [Itinerário formativo de aprofundamento (IFA) {20} forem 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 38,
     "nome": "Profissional escolar leciona no Itinerário de formação técnica e profissional (IFTP)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Função que exerce na turma] for 1, 5 ou 9, e [Itinerário de formação técnica e profissional (IFTP) {20}] for 1"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    }
   ],
   "grupos": [
    {
     "campos": "9 a 33",
     "nome": "Áreas do conhecimento/componentes curriculares que leciona",
     "regra": "Os códigos disponíveis para os campos de 9 a 33 devem ser [Áreas do conhecimento/componentes curriculares] informados como Sim (1) no respectivo registro 20"
    },
    {
     "campos": "34 a 37",
     "nome": "Área(s) do itinerário formativo",
     "regra": "Não podem todos os campos de 34 a 37 serem preenchidos com 0"
    }
   ]
  },
  {
   "tipo": "60",
   "descricao": "Aluno(a)",
   "campos": [
    {
     "n": 1,
     "nome": "Tipo de registro",
     "obg": "s",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser preenchido com 60"
     ]
    },
    {
     "n": 2,
     "nome": "Código de escola - Inep",
     "obg": "s",
     "tm": 8,
     "tipo": "num",
     "regras": [
      "Deve ser igual a [Código de escola - Inep] do registro 00 antecedente"
     ]
    },
    {
     "n": 3,
     "nome": "Código da pessoa física no sistema próprio",
     "obg": "s",
     "tm": 20,
     "tipo": "alfa",
     "regras": [
      "Deve ser um código informado no [Código da pessoa física no sistema próprio] do registro 30, nessa escola"
     ]
    },
    {
     "n": 4,
     "nome": "Identificação única (Inep)",
     "obg": "n",
     "tm": 12,
     "tipo": "num",
     "regras": [
      "Deve ser igual a [Identificação única (Inep)] do registro 30 correspondente. A correspondência entre os registros 30 e 60 é feita através de [Código da pessoa física no sistema próprio]"
     ]
    },
    {
     "n": 5,
     "nome": "Código da Turma na Entidade/Escola",
     "obg": "s",
     "tm": 20,
     "tipo": "alfa",
     "regras": [
      "Deve ser um código informado no [Código da Turma na Entidade/Escola] de algum registro 20 dessa escola"
     ]
    },
    {
     "n": 6,
     "nome": "Código da turma no INEP",
     "obg": "n",
     "tm": 0,
     "tipo": "alfa",
     "regras": [
      "Deve ser nulo (esse campo é usado somente na Exportação)"
     ]
    },
    {
     "n": 7,
     "nome": "Código da Matrícula do(a) aluno(a)",
     "obg": "n",
     "tm": 0,
     "tipo": "alfa",
     "regras": [
      "Deve ser nulo (esse campo é usado somente na Exportação)"
     ]
    },
    {
     "n": 8,
     "nome": "Turma multi",
     "obg": "c",
     "tm": 2,
     "tipo": "num",
     "regras": [
      "Deve ser nulo quando [Etapa {20}] for diferente de 3, 22, 23, 72, 56 e 64",
      "Deve ser 1 ou 2 quando [Etapa {20}] for 3",
      "Deve ser 14, 15, 16, 17, 18, 19, 20, 21 ou 41 quando [Etapa {20}] for 22 ou 23",
      "Deve ser 69 ou 70 quando [Etapa {20}] for 72",
      "Deve ser 1, 2, 14, 15, 16, 17, 18, 19, 20, 21 ou 41 quando [Etapa {20}] for 56",
      "Deve ser 39 ou 40 quando [Etapa {20}] for 64"
     ],
     "tabela": "Etapas"
    },
    {
     "n": 9,
     "nome": "Carga horária integralizada pelo(a) aluno(a) (em horas) [novo em 2026]",
     "obg": "c",
     "tm": 4,
     "tipo": "num",
     "regras": [
      "Esse campo é opcional, e só pode ser preenchido quando [Itinerário de formação técnica e profissional (IFTP) {20}] for 1, ou quando [Etapa {20}] for 39, 40, 67, 68, 73 ou 75",
      "Para informar que o(a) aluno(a) não tem carga horária integralizada, use o algarismo 0 (zero)"
     ]
    },
    {
     "n": 10,
     "nome": "Desenvolvimento de funções cognitivas",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Tipo de turma {20}] for 5, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 11,
     "nome": "Desenvolvimento de vida autônoma",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Tipo de turma {20}] for 5, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 12,
     "nome": "Enriquecimento curricular",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Tipo de turma {20}] for 5, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 13,
     "nome": "Ensino da informática acessível",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Tipo de turma {20}] for 5, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 14,
     "nome": "Ensino da Língua Brasileira de Sinais (Libras)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Tipo de turma {20}] for 5, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 15,
     "nome": "Ensino da Língua Portuguesa como Segunda Língua",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Tipo de turma {20}] for 5, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 16,
     "nome": "Ensino das técnicas do cálculo no Soroban",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Tipo de turma {20}] for 5, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 17,
     "nome": "Ensino de Sistema Braille",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Tipo de turma {20}] for 5, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 18,
     "nome": "Ensino de técnicas para orientação e mobilidade",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Tipo de turma {20}] for 5, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 19,
     "nome": "Ensino de uso da Comunicação Alternativa e Aumentativa (CAA)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Tipo de turma {20}] for 5, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 20,
     "nome": "Ensino de uso de recursos ópticos e não ópticos",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Tipo de turma {20}] for 5, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 21,
     "nome": "Recebe escolarização em outro espaço (diferente da escola)",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1, 2 ou 3 quando [Tipo de turma {20}] for 6 ou 9, [Tipo de mediação didático-pedagógica {20}] for 1, e [Local de funcionamento diferenciado da turma {20}] for 0, senão deve ser nulo"
     ],
     "dominio": {
      "1": "Não recebe escolarização fora da escola",
      "2": "Em hospital",
      "3": "Em domicílio"
     }
    },
    {
     "n": 22,
     "nome": "Transporte escolar público",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Tipo de mediação didático-pedagógica {20}] for 1 ou 2, [Tipo de turma {20}] for 6 ou 9, e [País de residência {30}] for 76, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não utiliza",
      "1": "Utiliza"
     }
    },
    {
     "n": 23,
     "nome": "Poder Público responsável pelo transporte escolar",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 1 ou 2 quando [Transporte escolar público] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "1": "Estadual",
      "2": "Municipal"
     }
    },
    {
     "n": 24,
     "nome": "Rodoviário - Bicicleta",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Transporte escolar público] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 25,
     "nome": "Rodoviário - Microônibus",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Transporte escolar público] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 26,
     "nome": "Rodoviário - Ônibus",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Transporte escolar público] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 27,
     "nome": "Rodoviário – Tração Animal",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Transporte escolar público] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 28,
     "nome": "Rodoviário - Vans/Kombis",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Transporte escolar público] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 29,
     "nome": "Rodoviário - Outro",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Transporte escolar público] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 30,
     "nome": "Aquaviário - Capacidade de até 5 aluno(a)s",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Transporte escolar público] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 31,
     "nome": "Aquaviário - Capacidade entre 5 a 15 aluno(a)s",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Transporte escolar público] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 32,
     "nome": "Aquaviário - Capacidade entre 15 a 35 aluno(a)s",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Transporte escolar público] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    },
    {
     "n": 33,
     "nome": "Aquaviário - Capacidade acima de 35 aluno(a)s",
     "obg": "c",
     "tm": 1,
     "tipo": "selec",
     "regras": [
      "Deve ser 0 ou 1 quando [Transporte escolar público] for 1, senão deve ser nulo"
     ],
     "dominio": {
      "0": "Não",
      "1": "Sim"
     }
    }
   ],
   "grupos": [
    {
     "campos": "10 a 20",
     "nome": "Tipo de atendimento educacional especializado",
     "regra": "Pelo menos um dos campos de 10 a 20 deve ser 1 quando [Tipo de turma {20}] for 5"
    },
    {
     "campos": "24 a 33",
     "nome": "Tipo de veículo utilizado no transporte escolar público",
     "regra": "Os campos 24 a 33 não podem ser todos 0 ou todos 1"
    }
   ]
  }
 ],
 "regrasGerais": [
  "Deve ser utilizado o padrão ISO-8859-1 de codificação de caracteres",
  "O arquivo deve possuir a extensão .txt, tamanho máximo de 20Mb, conter no nome o máximo 20 caracteres, somente poderá conter letras, números e underscore, sem espaços",
  "Cada linha deve iniciar com 00, 10, 20, 30, 40, 50, 60, ou 99",
  "O registro 00 deve ter 53 campos",
  "O registro 10 deve ter 187 campos",
  "O registro 20 deve ter 66 campos",
  "O registro 30 deve ter 110 campos",
  "O registro 40 deve ter 7 campos",
  "O registro 50 deve ter 38 campos",
  "O registro 60 deve ter 33 campos",
  "O registro 00 deve vir no começo do arquivo ou após um registro 40 ou após um registro 60",
  "O registro 10 deve vir após um registro 00",
  "O registro 20 deve vir após um registro 10 ou após um registro 20",
  "O registro 30 deve vir após um registro 00 ou após um registro 20 ou após um registro 30",
  "O registro 40 deve vir após um registro 30 ou após um registro 40",
  "O registro 50 deve vir após um registro 40 ou após um registro 50",
  "O registro 60 deve vir após um registro 50 ou após um registro 60",
  "Somente os registros 00, 30 e 40 devem ser preenchidos quando [Situação de funcionamento {00}] for 2 ou 3",
  "Deve ter, pelo menos, um registro de cada para a escolas em atividade",
  "Deve haver somente um registro 00 e um registro 10 para cada escola",
  "Deve haver até três registros 40 para cada escola",
  "Deve haver um registro \"99|\" (99 seguido de um pipe \"|\") ao final do arquivo, independentemente do número de escolas, sinalizando o final do arquivo",
  "Os arquivos devem ter no máximo 100 escolas",
  "Cada escola pode ter no máximo 1.500 turmas",
  "Não pode haver para a mesma escola mais de um registro 20 com [Nome da Turma], [Tipo de mediação didático-pedagógica], [Dias da semana e horários de funcionamento da turma], [Tipo de turma], [Local de funcionamento diferenciado], [Turma de Educação Especial (classe especial)] e [Etapa], iguais",
  "Todas as turmas (registro 20) devem ter, pelo menos, um aluno (registro 60) vinculado",
  "Todas as turmas (registro 20) devem ter, pelo menos, um profissional (registro 50) vinculado",
  "Não pode haver letras minúsculas nem caracteres acentuados",
  "Não é permitida a descaracterização da Pessoa física A descaracterização é a alteração de mais de um campo do Grupo 1 com qualquer campo do Grupo 2, ou três campos do grupo 1; Grupo 1: Nome completo, data de nascimento, filiação 1, filiação 2; Grupo 2: sexo, cor/raça, país de nacionalidade, município de nascimento, Pessoa física com deficiência, transtorno do espectro autista e altas habilidades ou superdotação; Observação: considerar a filiação 1 juntamente com a filiação 2, ou seja, se esses campos estiverem invertidos (filiação 1 na filiação 2 ou filiação 2 na filiação 1) não contar como sendo uma alteração",
  "Uma pessoa (registro 30) pode ter apenas um registros na mesma turma, seja de aluno x aluno, profissional x profissional, ou profissional x aluno",
  "Um aluno não pode ter dois vínculos em turmas presenciais diferentes, com horário coincidente conforme a Tabela de Regras Horários Coincidentes",
  "Um aluno não pode ter mais de quatro vínculos em turmas de escolarização que tenham etapa",
  "Um aluno não pode ter mais de dois vínculos em turmas de escolarização que tenham etapa diferente de 39, 40, 64 e 68",
  "Um aluno não pode ter mais de quatro vínculos em turmas de AEE ou Atividade Complementar sem Escolarização",
  "Um aluno não pode ter vínculo em turma de Itinerário Formativo exclusivo (IFA ou IFTP sem FGB) e, ao mesmo tempo, ter vínculo em turma com etapa 1, 2, 14, 15, 16, 17 ou 18",
  "Quando ocorrer um erro não previsto nas regras, será apresentada a mensagem de erro: \"Erro interno. Ocorreu um erro não previsto. Entre em contato com o Inep\"",
  "Se [Identificação única (Inep) {30}] for preenchido, a identificação da pessoa física será realizada conforme [Identificação única (Inep) {30}]",
  "Se [Identificação única (Inep) {30}] não estiver preenchido, e o campo [Número do CPF {30}] estiver preenchido, a identificação da pessoa física será realizada conforme [Número do CPF {30}]",
  "Se [Identificação única (Inep) {30}] e [Número do CPF {30}] não estiverem preenchidos, e [Certidão Nova {30}] estiver preenchida, a identificação da pessoa física será realizada conforme [Certidão Nova {30}]",
  "Se [Identificação única (Inep) {30}], [Número do CPF {30}] e [Certidão Nova {30}] não estiverem preenchidos, será pesquisado na base do Inep (tabela de pessoa física], pelo nome, data de nascimento e filiação (considerar a filiação 1 juntamente com a filiação 2, mesmo se invertidos). Se for encontrado apenas um resultado, a identificação da pessoa física deve ser realizada conformes esses dados. Se for encontrado mais de um resultado ou nenhum resultado, será criado um novo registro de pessoa física (nova Identificação única)",
  "As mensagens de erro para cada regra são a descrição da própria regra para todos os campos de qualquer registro",
  "Pode haver alterações no texto da regra com a finalidade de melhor descrevê-la, mas que não altera a regra em si. Para indicar isso, criamos uma nova indicação de cor \"Ajuste textual\". Isso será usado também quando houver inclusão ou exclusão de campo, para indicar a mudança de referência na regra."
 ],
 "tabelas": {
  "etapas": {
   "1": "Educação infantil - creche (0 a 3 anos)",
   "2": "Educação infantil - pré-escola (4 e 5 anos)",
   "3": "Educação infantil - unificada (0 a 5 anos)",
   "14": "Ensino fundamental de 9 anos - 1º Ano",
   "15": "Ensino fundamental de 9 anos - 2º Ano",
   "16": "Ensino fundamental de 9 anos - 3º Ano",
   "17": "Ensino fundamental de 9 anos - 4º Ano",
   "18": "Ensino fundamental de 9 anos - 5º Ano",
   "19": "Ensino fundamental de 9 anos - 6º Ano",
   "20": "Ensino fundamental de 9 anos - 7º Ano",
   "21": "Ensino fundamental de 9 anos - 8º Ano",
   "22": "Ensino fundamental de 9 anos - multi",
   "23": "Ensino fundamental de 9 anos - correção de fluxo",
   "25": "Ensino médio - 1ª Série",
   "26": "Ensino médio - 2ª Série",
   "27": "Ensino médio - 3ª Série",
   "28": "Ensino médio - 4ª Série",
   "29": "Ensino médio - não seriada",
   "30": "Curso técnico integrado (ensino médio integrado à formação técnica e profissional) 1ª Série",
   "31": "Curso técnico integrado (ensino médio integrado à formação técnica e profissional) 2ª Série",
   "32": "Curso técnico integrado (ensino médio integrado à formação técnica e profissional) 3ª Série",
   "33": "Curso técnico integrado (ensino médio integrado à formação técnica e profissional) 4ª Série",
   "34": "Curso técnico integrado (ensino médio integrado à formação técnica e profissional) não seriada",
   "35": "Ensino médio - normal/magistério - 1ª Série",
   "36": "Ensino médio - normal/magistério - 2ª Série",
   "37": "Ensino médio - normal/magistério - 3ª Série",
   "38": "Ensino médio - normal/magistério - 4ª Série",
   "39": "Curso técnico - concomitante",
   "40": "Curso técnico - subsequente",
   "41": "Ensino fundamental de 9 anos - 9º Ano",
   "56": "Educação infantil e ensino fundamental - multietapa",
   "64": "Curso técnico misto",
   "67": "Curso FIC integrado na modalidade EJA - nível médio",
   "68": "Qualificação profissional (Curso FIC) - concomitante",
   "69": "EJA - Ensino fundamental - anos iniciais (1º segmento)",
   "70": "EJA - Ensino fundamental - anos finais (2º segmento)",
   "71": "EJA - Ensino médio (3º segmento)",
   "72": "EJA - Ensino fundamental - anos iniciais e anos finais (EJA Multietapas)",
   "73": "Curso FIC integrado na modalidade EJA - nível fundamental",
   "74": "Curso técnico integrado na modalidade EJA (EJA de nível médio integrada à formação técnica e profissional)",
   "75": "Qualificação profissional (Curso FIC) - não vinculada"
  },
  "paises": {
   "4": "Afeganistão",
   "8": "Albânia",
   "10": "Antártida",
   "12": "Argélia",
   "16": "Samoa Americana",
   "20": "Andorra",
   "24": "Angola",
   "28": "Antígua e Barbuda",
   "31": "Azerbaijão",
   "32": "Argentina",
   "36": "Austrália",
   "40": "Áustria",
   "44": "Bahamas",
   "48": "Bahrein",
   "50": "Bangladesh",
   "51": "Armênia",
   "52": "Barbados",
   "56": "Bélgica",
   "60": "Bermudas",
   "64": "Butão",
   "68": "Bolívia",
   "70": "Bósnia e Herzegovina",
   "72": "Botswana",
   "74": "Ilha Bouvet",
   "76": "Brasil",
   "84": "Belize",
   "86": "Território Britânico do Oceano Índico",
   "90": "Ilhas Salomão",
   "92": "Ilhas Virgens Britânicas",
   "96": "Brunei",
   "100": "Bulgária",
   "104": "Myanmar",
   "108": "Burundi",
   "112": "Bielorrússia",
   "116": "Camboja",
   "120": "Camarões",
   "124": "Canadá",
   "132": "Cabo Verde",
   "136": "Ilhas Cayman",
   "140": "República Centro-Africana",
   "144": "Sri Lanka",
   "148": "Chade",
   "152": "Chile",
   "156": "China",
   "158": "República da China",
   "162": "Ilhas Natal",
   "166": "Ilhas Cocos (Keeling)",
   "170": "Colômbia",
   "174": "Comores",
   "175": "Mayotte",
   "178": "República do Congo",
   "180": "República Democrática do Congo",
   "184": "Ilhas Cook",
   "188": "Costa Rica",
   "191": "Croácia",
   "192": "Cuba",
   "196": "Chipre",
   "203": "República Tcheca",
   "204": "Benim",
   "208": "Dinamarca",
   "212": "Dominica",
   "214": "República Dominicana",
   "218": "Equador",
   "222": "El Salvador",
   "226": "Guiné Equatorial",
   "231": "Etiópia",
   "232": "Eritreia",
   "233": "Estônia",
   "234": "Ilhas Feroe",
   "238": "Ilhas Malvinas",
   "239": "Ilhas Geórgia do Sul e Sandwich do Sul",
   "242": "Fiji",
   "246": "Finlândia",
   "248": "Ilhas Aland",
   "250": "França",
   "254": "Guiana Francesa",
   "258": "Polinésia Francesa",
   "260": "Terras Austrais e Antárticas Francesas",
   "262": "Djibouti",
   "266": "Gabão",
   "268": "Geórgia",
   "270": "Gâmbia",
   "275": "Palestina",
   "276": "Alemanha",
   "288": "Gana",
   "292": "Gibraltar",
   "296": "Kiribati",
   "300": "Grécia",
   "304": "Groenlândia",
   "308": "Granada",
   "312": "Guadalupe",
   "316": "Guam",
   "320": "Guatemala",
   "324": "Guiné",
   "328": "Guiana",
   "332": "Haiti",
   "334": "Ilha Heard e Ilhas McDonald",
   "336": "Vaticano",
   "340": "Honduras",
   "344": "Hong Kong",
   "348": "Hungria",
   "352": "Islândia",
   "356": "Índia",
   "360": "Indonésia",
   "364": "Irã",
   "368": "Iraque",
   "372": "Irlanda",
   "376": "Israel",
   "380": "Itália",
   "384": "Costa do Marfim",
   "388": "Jamaica",
   "392": "Japão",
   "398": "Cazaquistão",
   "400": "Jordânia",
   "404": "Quénia",
   "408": "Coreia do Norte",
   "410": "Coreia do Sul",
   "414": "Kuwait",
   "417": "República Quirguiz",
   "418": "Laos",
   "422": "Líbano",
   "426": "Lesoto",
   "428": "Letónia",
   "430": "Libéria",
   "434": "Líbia",
   "438": "Liechtenstein",
   "440": "Lituânia",
   "442": "Luxemburgo",
   "446": "Macau",
   "450": "Madagáscar",
   "454": "Malawi",
   "458": "Malásia",
   "462": "Maldivas",
   "466": "Mali",
   "470": "Malta",
   "474": "Martinica",
   "478": "Mauritânia",
   "480": "Maurícia",
   "484": "México",
   "492": "Mônaco",
   "496": "Mongólia",
   "498": "Moldávia",
   "499": "Montenegro",
   "500": "Montserrat",
   "504": "Marrocos",
   "508": "Moçambique",
   "512": "Omã",
   "516": "Namíbia",
   "520": "Nauru",
   "524": "Nepal",
   "528": "Holanda",
   "531": "Curaçao",
   "533": "Aruba",
   "534": "Sint Maarten (Parte Holandesa)",
   "535": "Bonaire, Saint Eustatius E Saba",
   "540": "Nova Caledónia",
   "548": "Vanuatu",
   "554": "Nova Zelândia",
   "558": "Nicarágua",
   "562": "Níger",
   "566": "Nigéria",
   "570": "Niue",
   "574": "Ilha Norfolk",
   "578": "Noruega",
   "580": "Ilhas Marianas do Norte",
   "581": "Ilhas Menores Distantes dos Estados Unidos",
   "583": "Estados Federados da Micronésia",
   "584": "Ilhas Marshall",
   "585": "Palau",
   "586": "Paquistão",
   "591": "Panamá",
   "598": "Papua-Nova Guiné",
   "600": "Paraguai",
   "604": "Peru",
   "608": "Filipinas",
   "612": "Ilhas Pitcairn",
   "616": "Polônia",
   "620": "Portugal",
   "624": "Guiné-Bissau",
   "626": "Timor-Leste",
   "630": "Porto Rico",
   "634": "Catar",
   "638": "Réunion",
   "642": "Roménia",
   "643": "Rússia",
   "646": "Ruanda",
   "652": "São Bartolomeu",
   "654": "Santa Helena",
   "659": "São Cristóvão e Nevis",
   "660": "Anguilla",
   "662": "Santa Lúcia",
   "663": "Saint-Martin (Parte Francesa)",
   "666": "São Pedro e Miquelão",
   "670": "São Vicente e Granadinas",
   "674": "San Marino",
   "678": "São Tomé e Príncipe",
   "682": "Arábia Saudita",
   "686": "Senegal",
   "688": "Sérvia",
   "690": "Seicheles",
   "694": "Serra Leoa",
   "702": "Cingapura",
   "703": "Eslováquia",
   "704": "Vietnã",
   "705": "Eslovênia",
   "706": "Somália",
   "710": "África do Sul",
   "716": "Zimbábue",
   "724": "Espanha",
   "728": "Sudão Do Sul",
   "729": "Sudão",
   "732": "Saara Ocidental",
   "740": "Suriname",
   "744": "Svalbard and Jan Mayen",
   "748": "Suazilândia",
   "752": "Suécia",
   "756": "Suíça",
   "760": "Síria",
   "762": "Tajiquistão",
   "764": "Tailândia",
   "768": "Togo",
   "772": "Tokelau",
   "776": "Tonga",
   "780": "Trinidad e Tobago",
   "784": "Emirados Árabes Unidos",
   "788": "Tunísia",
   "792": "Turquia",
   "795": "Turcomenistão",
   "796": "Turks e Caicos",
   "798": "Tuvalu",
   "800": "Uganda",
   "804": "Ucrânia",
   "807": "Macedônia",
   "818": "Egito",
   "826": "Reino Unido",
   "831": "Guernsey",
   "832": "Jersey",
   "833": "Ilha de Man",
   "834": "Tanzânia",
   "840": "Estados Unidos",
   "850": "Ilhas Virgens Americanas",
   "854": "Burkina Faso",
   "858": "Uruguai",
   "860": "Uzbequistão",
   "862": "Venezuela",
   "876": "Wallis e Futuna",
   "882": "Samoa",
   "887": "Iémen",
   "894": "Zâmbia",
   "999": "Outra Nacionalidade"
  },
  "areas": {
   "6": "Língua /Literatura Portuguesa",
   "7": "Língua /Literatura estrangeira - Inglês",
   "8": "Língua /Literatura estrangeira - Espanhol",
   "30": "Língua/Literatura estrangeira - Francês",
   "9": "Língua /Literatura estrangeira - outra",
   "27": "Língua indígena",
   "23": "Libras",
   "31": "Língua Portuguesa como Segunda Língua",
   "10": "Arte (Educação Artística, Teatro, Dança, Música, Artes Plásticas e outras)",
   "11": "Educação Física",
   "3": "Matemática",
   "1": "Química",
   "2": "Física",
   "4": "Biologia",
   "5": "Ciências",
   "12": "História",
   "13": "Geografia",
   "14": "Filosofia",
   "28": "Estudos Sociais",
   "29": "Sociologia",
   "16": "Informática/Computação",
   "17": "Áreas do conhecimento profissionalizantes",
   "25": "Áreas do conhecimento pedagógicas",
   "26": "Ensino religioso",
   "32": "Estágio curricular supervisionado",
   "33": "Projeto de vida",
   "99": "Outras áreas do conhecimento"
  }
 }
};
