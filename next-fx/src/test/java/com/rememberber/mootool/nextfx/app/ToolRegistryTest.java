package com.rememberber.mootool.nextfx.app;

import com.rememberber.mootool.nextfx.domain.ToolGroupId;
import com.rememberber.mootool.nextfx.domain.ToolId;
import com.rememberber.mootool.nextfx.domain.ToolStatus;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class ToolRegistryTest {

    @Test
    void keepsTwentySixStableIdsInSourceOrder() {
        assertThat(ToolId.values()).hasSize(26);
        assertThat(ToolRegistry.all()).hasSize(26);
        assertThat(ToolRegistry.all().getFirst().id()).isEqualTo(ToolId.MOOTOOL);
        assertThat(ToolRegistry.all().getLast().id()).isEqualTo(ToolId.HARDWARE);
        assertThat(ToolRegistry.GROUP_ORDER).containsExactly(
                ToolGroupId.TEXT, ToolGroupId.DEV, ToolGroupId.NETWORK,
                ToolGroupId.ENCODE, ToolGroupId.DAILY, ToolGroupId.SYSTEM
        );
    }

    @Test
    void historyAndFavoriteFlagsMatchElectronRegistry() {
        assertThat(ToolRegistry.require(ToolId.MOOTOOL).supportsHistory()).isFalse();
        assertThat(ToolRegistry.require(ToolId.HARDWARE).supportsHistory()).isFalse();
        assertThat(ToolRegistry.require(ToolId.MESSAGE_BOARD).supportsHistory()).isFalse();
        assertThat(ToolRegistry.require(ToolId.JSON).supportsHistory()).isTrue();
        assertThat(ToolRegistry.require(ToolId.REGEX).supportsFavorites()).isTrue();
        assertThat(ToolRegistry.require(ToolId.CRON).supportsFavorites()).isTrue();
        assertThat(ToolRegistry.require(ToolId.COLOR_BOARD).supportsFavorites()).isTrue();
        assertThat(ToolRegistry.require(ToolId.JSON).supportsFavorites()).isFalse();
    }

    @Test
    void activeImplementedToolsAreInProgress() {
        assertThat(ToolRegistry.require(ToolId.MOOTOOL).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.JSON).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.ENCODE).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.REGEX).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.QUICK_NOTE).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.TEXT_DIFF).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.REFORMAT).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.CRON).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.TIME_CONVERT).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.CALCULATOR).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.UA_PARSE).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.COLOR_BOARD).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.YML_PROPERTIES).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.CRYPTO).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.NET).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.HTTP).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.PROTOBUF).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.HOST).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.JAVA).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.TRANSLATION).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.VARIABLES).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.QR_CODE).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.MESSAGE_BOARD).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.HARDWARE).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.PDF).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.require(ToolId.IMAGE).status()).isEqualTo(ToolStatus.IN_PROGRESS);
        assertThat(ToolRegistry.all().stream().filter(item -> item.status() == ToolStatus.PLACEHOLDER)).isEmpty();
    }

    @Test
    void searchMatchesLocalizedKeywords() {
        assertThat(ToolRegistry.search("json").getFirst().id()).isEqualTo(ToolId.JSON);
        assertThat(ToolRegistry.search("随手记").getFirst().id()).isEqualTo(ToolId.QUICK_NOTE);
        assertThat(ToolRegistry.search("xyz-unknown")).isEmpty();
    }
}
