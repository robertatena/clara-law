// Gera o texto pronto pra colar no campo de relato de uma reclamação no
// consumidor.gov.br — registro mais simples que a notificação formal (ver
// lib/gerar-email-empresa.ts), reaproveitando a mesma descricaoCaso já usada
// pra montar aquele e-mail. Função pura — sem DOM, sem Supabase — pra rodar
// tanto no client (/enviar, resultado) quanto no servidor (/meu-caso, a
// partir do que foi persistido em leads.descricao_caso).

function removerLinks(texto: string): string {
  return texto.replace(/(https?:\/\/|www\.)[^\s]+/gi, "[link removido]");
}

const INTRO_POR_TIPO: Record<string, string> = {
  voo_atrasado: "Meu voo atrasou e a companhia aérea não me deu a assistência devida.",
  voo_cancelado: "Meu voo foi cancelado e não recebi uma solução adequada da companhia aérea.",
  bagagem: "Minha bagagem foi extraviada ou danificada em um voo e a companhia aérea não resolveu.",
  produto_defeito: "Comprei um produto com defeito e a empresa não resolveu o problema.",
  cobranca_indevida: "Estou sendo cobrado por um valor que não devo (ou tive meu nome negativado sem motivo).",
  servico_nao_entregue: "Contratei e paguei por um serviço que não foi entregue.",
};

export function gerarTextoConsumidorGov(tipo: string, descricaoBruta: string): string {
  const descricao = removerLinks(descricaoBruta || "").trim();

  const matchEmpresa = descricao.match(/Empresa: ([^.]+)\./);
  const matchCia = descricao.match(/pela ([^.]+)\./);
  const empresa = matchEmpresa?.[1]?.trim() || matchCia?.[1]?.trim() || "";

  const intro = INTRO_POR_TIPO[tipo] || "Tive um problema de consumo que ainda não foi resolvido pela empresa.";
  const empresaLinha = empresa ? `Empresa envolvida: ${empresa}.\n\n` : "";

  return `${intro}

${empresaLinha}${descricao}

Já entrei em contato com a empresa por e-mail, mas ainda não obtive uma solução. Peço a intervenção desta plataforma para que a empresa responda e resolva o problema.`;
}
