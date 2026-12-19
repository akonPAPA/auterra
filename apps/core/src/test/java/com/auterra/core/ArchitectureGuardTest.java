package com.auterra.core;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchRule;

/** First ArchUnit guard for G2-A; it is a boundary baseline, not proof of full module isolation yet. */
@AnalyzeClasses(packages = "com.auterra.core", importOptions = com.tngtech.archunit.core.importer.ImportOption.DoNotIncludeTests.class)
class ArchitectureGuardTest {
    @ArchTest
    static final ArchRule coreDoesNotDependOnOrm =
        noClasses().should().dependOnClassesThat().resideInAnyPackage("jakarta.persistence..", "javax.persistence..", "org.hibernate..", "org.jooq..");

    @ArchTest
    static final ArchRule coreDoesNotDependOnWebLayer =
        noClasses().should().dependOnClassesThat().resideInAnyPackage("org.springframework.web..", "jakarta.servlet..");

    @ArchTest
    static final ArchRule coreDoesNotDependOnMedusaOrNode =
        noClasses().should().dependOnClassesThat().resideInAnyPackage("com.auterra.commerce..", "com.auterra.storefront..");
}
