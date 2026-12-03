// src/components/ranking/abrirStory.ts
//
// Junta as peças da issue #72: a partir dos dados de uma linha do ranking, abre a
// prévia do story, que gera a imagem no navegador e oferece compartilhar/baixar.

import {
  montarStory,
  nomeArquivoStory,
  textoDeCompartilhamento,
  type DadosStory,
} from "../../domain/ranking/story";
import { comBase } from "../../utils/url";
import { carregarLogoStory, gerarStoryBlob } from "./storyCanvas";
import { abrirPreviaStory, type Previa } from "./compartilhar";

/** Logo clara (letras brancas), própria para o fundo azul do story. */
const LOGO_STORY = "/logo-pingo-ftv-claro.png";

export function abrirStoryDaDupla(dados: DadosStory, origem?: HTMLElement | null): Previa {
  const modelo = montarStory(dados);
  return abrirPreviaStory({
    titulo: "Compartilhar no Instagram",
    descricaoImagem: modelo.descricao,
    nomeArquivo: nomeArquivoStory(dados),
    textoCompartilhar: textoDeCompartilhamento(dados),
    origem,
    gerar: () =>
      gerarStoryBlob(modelo, { carregarLogo: () => carregarLogoStory(comBase(LOGO_STORY)) }),
  });
}
