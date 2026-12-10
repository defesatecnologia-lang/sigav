import { Box, VisuallyHidden } from "@mantine/core";
import Meta from "../components/Meta";
import useConfig from "../hooks/config.hook";

export default function Home() {
  const config = useConfig();

  return (
    <>
      <Meta title="Home" />
      {/* Título acessível fora da tela: a home é só a imagem, mas o documento
          precisa de um h1 (leitores de tela e estrutura da página). Ele não
          aparece visualmente — os testes E2E o usam como marcador de que a
          home carregou (loginAsAdmin em e2e/lib/helpers.ts). */}
      <VisuallyHidden component="h1">
        {config.get("general.appName")}
      </VisuallyHidden>
      {/* Imagem institucional centralizada: em vez de ocupar a tela inteira
          (full-bleed com corte), ela é reduzida para caber na área útil e
          centralizada, sempre inteira (object-fit: contain, sem cortes).
          O Container do layout já aplica as margens laterais automáticas
          (max-width + margin-inline: auto), sobrando espaço nas laterais. */}
      <Box
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexGrow: 1,
          paddingBlock: "var(--mantine-spacing-xl)",
        }}
      >
        <img
          src="/img/images/home.png"
          alt={config.get("general.appName")}
          style={{
            display: "block",
            width: "auto",
            height: "auto",
            // Nunca maior que o espaço disponível: na largura, o container do
            // layout; na altura, um limite relativo à viewport para não
            // estourar entre o cabeçalho e o rodapé.
            maxWidth: "100%",
            maxHeight: "min(72vh, 760px)",
            objectFit: "contain",
            objectPosition: "center",
            borderRadius: "var(--mantine-radius-lg)",
          }}
        />
      </Box>
    </>
  );
}
