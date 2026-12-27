package com.luoboduner.moo.tool.ui.listener.func;

import cn.hutool.core.util.StrUtil;
import com.luoboduner.moo.tool.App;
import com.luoboduner.moo.tool.ui.FuncConsts;
import com.luoboduner.moo.tool.ui.form.func.YmlPropertiesForm;
import com.luoboduner.moo.tool.util.FuncHistoryUtil;
import com.luoboduner.moo.tool.util.YamlValidateUtil;
import com.luoboduner.moo.tool.ui.component.StructuredDataUi;
import com.luoboduner.moo.tool.util.I18n;
import com.luoboduner.moo.tool.util.MsgUtil;
import com.luoboduner.moo.tool.util.YmlAndPropUtil;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;

import javax.swing.*;

/**
 * <pre>
 * YmlPropertiesListener
 * </pre>
 *
 * @author <a href="https://github.com/rememberber">RememBerBer</a>
 * @since 2019/10/14.
 */
@Slf4j
public class YmlPropertiesListener {
    public static void addListeners() {
        YmlPropertiesForm ymlForm = YmlPropertiesForm.getInstance();

        ymlForm.getProperties2ymlButton().addActionListener(e -> {
            String propStr = ymlForm.getPropertiesTextArea().getText();
            if (StrUtil.isBlank(propStr)) {
                return;
            }
            String result = YmlAndPropUtil.convertProp2Yml(propStr);
            ymlForm.getYmlTextArea().setText(result);
            saveHistory("Properties转YAML", "Prop2Yml", propStr, result);
        });

        ymlForm.getYml2propertiesButton().addActionListener(e -> {
            String ymlStr = ymlForm.getYmlTextArea().getText();
            if (StrUtil.isBlank(ymlStr)) {
                return;
            }
            String result = YmlAndPropUtil.convertYml2Prop(ymlStr);
            ymlForm.getPropertiesTextArea().setText(result);
            saveHistory("YAML转Properties", "Yml2Prop", ymlStr, result);
        });

        ymlForm.getYamlValidateButton().addActionListener(e -> {
            var input=ymlForm.getYamlValidateInputTextArea();
            String text=input.getText();
            StructuredDataUi.run(input,()->YamlValidateUtil.validate(text), result->{
                if(!text.equals(input.getText()))return;
                String output=result.valid()?YamlValidateUtil.formatSuccessMessage(result):"✗ "+YamlValidateUtil.formatErrorMessage(result);
                ymlForm.getYamlValidateResultTextArea().setText(output);
                ymlForm.getYamlValidateResultTextArea().setCaretPosition(0);
                if(!result.valid())StructuredDataUi.locate(input,new com.luoboduner.moo.tool.util.StructuredDataTools.SyntaxFailure(result.message(),result.line(),result.column()));
                saveHistory("YAML校验","YamlValidate",text,output);
            },error->{if(text.equals(input.getText()))ymlForm.getYamlValidateResultTextArea().setText(StructuredDataUi.detail(error));});
        });

        ymlForm.getYamlFormatButton().addActionListener(e -> {
            var input=ymlForm.getYamlValidateInputTextArea();
            String text=input.getText();
            if(StrUtil.isBlank(text))return;
            StructuredDataUi.run(input,()->YamlValidateUtil.format(text),formatted->{
                if(!text.equals(input.getText()))return;
                input.setText(formatted);input.setCaretPosition(0);
                ymlForm.getYamlValidateResultTextArea().setText(I18n.get("yml.formatSuccess"));
                saveHistory("YAML格式化","YamlFormat",text,formatted);
            },error->{if(text.equals(input.getText()))ymlForm.getYamlValidateResultTextArea().setText(StructuredDataUi.detail(error));});
        });
    }

    private static void saveHistory(String summary, String operation, String input, String output) {
        if (StringUtils.isAllBlank(input, output)) {
            return;
        }
        FuncHistoryUtil.save(FuncConsts.YML_PROPERTIES, summary, input, output, operation);
        if (YmlPropertiesForm.getHistoryPanel() != null) {
            YmlPropertiesForm.getHistoryPanel().refreshListIfVisible();
        }
    }
}
